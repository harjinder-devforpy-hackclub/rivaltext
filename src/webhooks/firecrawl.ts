import {z} from 'zod';
import {unwrap,type Monid} from '../monid';
import type {Store} from '../db';
import {clean} from '../prompts';
import {push} from '../keiki';
import {log} from '../utils/logger';

const hint=z.object({type:z.literal('monitor.check.completed'),id:z.uuid(),data:z.tuple([z.object({monitorId:z.uuid(),checkId:z.uuid()})])});
export function parseHint(body:unknown){
  const parsed=hint.safeParse(body);
  if(parsed.success&&parsed.data.id===parsed.data.data[0].checkId)return parsed.data.data[0];
}
const check=z.object({id:z.uuid(),monitorId:z.uuid(),status:z.string(),summary:z.object({changed:z.number().int().nonnegative()})});
const page=z.object({url:z.string(),status:z.string(),judgment:z.object({meaningful:z.boolean(),reason:z.string().optional()}).nullish()});
const details=check.extend({pages:z.array(page)});
export function verifiedReason(raw:unknown,monitorId:string,checkId:string,domain:string){
  const {data}=z.object({success:z.literal(true),data:details}).parse(raw);
  if(data.monitorId!==monitorId||data.id!==checkId||data.status!=='completed'||!data.summary.changed)return;
  const changed=data.pages.find(p=>p.url.replace(/\/$/,'')===`https://${domain}/pricing`&&p.status==='changed'&&p.judgment?.meaningful===true);
  if(changed)return clean(changed.judgment?.reason||'A price or free-tier limit changed.',350);
}
export function firecrawl(api:Monid,db:Store,key:string){
  const busy=new Set<string>();
  const last=new Map<string,number>();
  return async (request:Request)=>{
    const quiet=()=>new Response(null,{status:204});
    const event=parseHint(await request.json().catch(()=>null));
    if(!event)return quiet();
    const {monitorId,checkId}=event;
    const watch=db.active(monitorId);
    if(!watch||db.seen(monitorId,checkId)||watch.last_check_id===checkId)return quiet();
    if(!key||watch.chat==='local-terminal')return new Response(null,{status:503});
    if(busy.has(monitorId)||Date.now()-(last.get(monitorId)??0)<2000)return new Response(null,{status:429});
    busy.add(monitorId);last.set(monitorId,Date.now());
    let claimed=false;
    try{
      const listing=unwrap(await api.run('checks',{pathParams:{monitorId},queryParams:{limit:10}}));
      const {data}=z.object({success:z.literal(true),data:z.array(check)}).parse(listing);
      const found=data.find(c=>c.monitorId===monitorId&&c.id===checkId);
      if(!found||found.status!=='completed'||found.summary.changed===0)return quiet();
      const verified=unwrap(await api.run('detail',{pathParams:{monitorId,checkId}}));
      const reason=verifiedReason(verified,monitorId,checkId,watch.domain);
      if(!reason||!db.claim(monitorId,checkId))return quiet();
      claimed=true;
      const target=watch.chat.startsWith('mcp:')?watch.chat.slice(4):watch.chat;
      await push(key,target,`RIVAL ALERT · ${watch.domain}\n${reason}`,`alert-${monitorId}-${checkId}`);
      db.delivered(monitorId,checkId);
      claimed=false;
      return quiet();
    }catch{
      if(claimed){try{db.release(monitorId,checkId);}catch{/* best effort */}}
      log('alert_verification_or_delivery_failed',503);
      return new Response(null,{status:503});
    }finally{busy.delete(monitorId);}
  };
}
