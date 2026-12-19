import {z} from 'zod';
import {unwrap,type Monid} from '../monid';
import type {Store} from '../db';
import {normalize, publicHostname} from '../utils/domain';
import {rawError} from '../utils/errors';

export function list(db:Store,chat:string){
  return db.list(chat).map(w=>`${w.domain} · ${w.status} · daily UTC`).join('\n')||'No watches yet.';
}
export function creation(domain:string,publicUrl:string,goal:string){
  return {body:{name:`RivalText ${domain}`.slice(0,256),goal,judgeEnabled:true,schedule:{text:'daily',timezone:'UTC'},targets:[{type:'scrape',urls:[`https://${normalize(domain)}/pricing`],scrapeOptions:{onlyMainContent:true}}],webhook:{url:`${publicUrl}/webhooks/firecrawl`,events:['monitor.check.completed']}}};
}
const creating=new Set<string>();
export async function monitor(api:Monid,db:Store,chat:string,domain:string,action:'watch'|'pause'|'release',publicUrl:string,signal:AbortSignal){
  const entries=db.list(chat).filter(w=>w.domain===domain);
  const active=entries.find(w=>w.status==='active');
  if(action!=='watch'){
    const target=active??entries[0];
    if(!target)return `No watch for ${domain}.`;
    if(target.status==='paused'&&action==='pause')return `${domain} is already paused.`;
    const pathParams={monitorId:target.id};
    try {
      const result=await api.run(action,action==='pause'?{pathParams,body:{status:'paused'}}:{pathParams},signal);
      unwrap(result);
    } catch (error) {
      if (/\b404\b|not found/i.test(rawError(error))) {
        if (db.change(chat,target.id,'released')) return `${domain} watch is no longer active.`;
      }
      throw error;
    }
    const status=action==='pause'?'paused':'released';
    if(!db.change(chat,target.id,status))throw Error('Watch not found');
    return `${domain} watch ${status}.`;
  }
  if(chat==='local-terminal')return 'Alerts need Keiki. Use iMessage to create a watch.';
  try {
    const url=new URL(publicUrl);
    if(url.protocol!=='https:'||!publicHostname(url.hostname)||url.origin!==publicUrl.replace(/\/$/,''))return 'Add a public HTTPS PUBLIC_URL to .env before creating a watch.';
  } catch { return 'Add a public HTTPS PUBLIC_URL to .env before creating a watch.'; }
  if(active)return `Already watching ${domain} daily.`;
  if(entries.length)return `Release the paused watch for ${domain} first.`;
  const key=JSON.stringify([chat,domain]);
  if(creating.has(key))return 'Watch setup is in progress.';
  creating.add(key);
  try{
    const goal='Only report actual changes to plan prices, charges, or free-tier limits. Ignore wording, formatting and navigation.';
    const result=await api.run('create',creation(domain,publicUrl,goal),signal);
    const created=z.object({success:z.literal(true),data:z.object({id:z.uuid(),status:z.string()})}).parse(unwrap(result));
    try {
      if(created.data.status!=='active')throw Error('Monitor was not active');
      db.watch(chat,created.data.id,domain,goal);
    } catch (error) {
      try { await api.run('release',{pathParams:{monitorId:created.data.id}},AbortSignal.timeout(15000)); } catch { /* best effort */ }
      throw error;
    }
    return `Watching ${domain}/pricing daily (UTC). I’ll text only for price or free-tier changes.`;
  }finally{creating.delete(key);}
}
