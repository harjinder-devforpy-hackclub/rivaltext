import {test,expect} from 'bun:test';
import {createKeikiHandler} from '@onkeiki/ai-sdk';
import {routes} from '../src/server';
import {Store} from '../src/db';
import {firecrawl,parseHint,verifiedReason,startWatchPoller} from '../src/webhooks/firecrawl';
import {Monid} from '../src/monid';
import {creation,monitor} from '../src/tools/monitor';

const monitorId=crypto.randomUUID(),checkId=crypto.randomUUID();
const event={type:'monitor.check.completed',id:checkId,data:[{monitorId,checkId,reason:'forged'}]};
test('unsigned Keiki, unknown monitor and forged requests cannot send',async()=>{
  const db=new Store(':memory:');
  try{
    const handler=createKeikiHandler({signingSecret:crypto.randomUUID(),onTurn:()=>{throw Error('unexpected turn')}});
    const app=routes(handler,firecrawl(new Monid(),db,''));
    expect((await app.request('/health')).status).toBe(200);
    const post={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(event)};
    const res=await app.request('/keiki/turn',post);
    expect(res.status).toBeGreaterThanOrEqual(400);expect(res.status).toBeLessThan(500);
    expect((await app.request('/webhooks/firecrawl',post)).status).toBe(204);
    const malformed=await app.request('/webhooks/firecrawl',{method:'POST',headers:{'Content-Type':'application/json'},body:'not json'});
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({error:'Invalid JSON body.'});
    const missingSecret=await firecrawl(new Monid(),db,'','top-secret')(new Request('http://localhost/webhooks/firecrawl',{method:'POST',body:JSON.stringify(event)}));
    expect(missingSecret.status).toBe(401);
    const wrongSecret=await firecrawl(new Monid(),db,'','top-secret')(new Request('http://localhost/webhooks/firecrawl',{method:'POST',headers:{'x-webhook-secret':'wrong'},body:JSON.stringify(event)}));
    expect(wrongSecret.status).toBe(401);
    expect(parseHint(event)).toEqual({monitorId,checkId});
    expect(parseHint({...event,id:crypto.randomUUID()})).toBeUndefined();
    expect(db.seen(monitorId,checkId)).toBe(false);
  }finally{db.close()}
});
test('only matching, completed, meaningful changes can reserve a delivery',()=>{
  const db=new Store(':memory:');
  try{
    const domain='klaviyo.com';db.begin('user','turn');db.watch('user',monitorId,domain,'price');
    const page={url:`https://${domain}/pricing`,status:'changed',judgment:{meaningful:false,reason:'Price changed'}};
    const check={id:checkId,monitorId,status:'completed',summary:{changed:1},pages:[page]};
    const verify=()=>verifiedReason({success:true,data:check},monitorId,checkId,domain);
    expect(verify()).toBeUndefined();page.judgment.meaningful=true;
    check.status='running';expect(verify()).toBeUndefined();check.status='completed';
    check.monitorId=crypto.randomUUID();expect(verify()).toBeUndefined();check.monitorId=monitorId;
    expect(verify()).toBe('Price changed');
    expect(verifiedReason({success:true,data:{id:checkId,monitorId,status:'completed',summary:{changed:1}}},monitorId,checkId,domain)).toBeUndefined();
    expect(db.claim(monitorId,checkId)).toBe(true);
    db.delivered(monitorId,checkId);expect(db.claim(monitorId,checkId)).toBe(false);
    expect(db.change('other',monitorId,'paused')).toBe(false);db.change('user',monitorId,'paused');
    expect(db.claim(monitorId,crypto.randomUUID())).toBe(false);
  }finally{db.close()}
});
test('daily pricing monitor creation uses the public pricing URL',()=>{
  expect(creation('klaviyo.com','https://example.com','Price').body.targets[0]?.urls).toEqual(['https://klaviyo.com/pricing']);
});
test('local chat cannot create a watch that never alerts',async()=>{
  const db=new Store(':memory:');
  try{
    db.begin('local-terminal','t');
    const api={run:async()=>{throw Error('unexpected create')}} as unknown as Monid;
    const answer=await monitor(api,db,'local-terminal','klaviyo.com','watch','https://example.com',AbortSignal.timeout(1000));
    expect(answer).toContain('Alerts need Keiki');
    expect(db.list('local-terminal')).toEqual([]);
  }finally{db.close()}
});
test('failed alert send releases its claim for webhook retry',async()=>{
  const db=new Store(':memory:');
  const originalFetch=globalThis.fetch;
  try{
    db.begin('user','turn');db.watch('user',monitorId,'klaviyo.com','price');
    const api={run:async(name:string)=>{
      const output=name==='checks'
        ? {success:true,data:[{id:checkId,monitorId,status:'completed',summary:{changed:1}}]}
        : {success:true,data:{id:checkId,monitorId,status:'completed',summary:{changed:1},pages:[{url:'https://klaviyo.com/pricing',status:'changed',judgment:{meaningful:true,reason:'New price'}}]}};
      return {output,receipt:{provider:'firecrawl',runId:'r',cost:0,http:200,status:'COMPLETED'}};
    }} as unknown as Monid;
    const handler=firecrawl(api,db,'key');
    const request=()=>new Request('http://localhost/webhooks/firecrawl',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(event)});
    let fail=true;
    globalThis.fetch=(async(url:string|URL|Request)=>{
      if(!String(url).includes('onkeiki'))throw Error('unexpected fetch');
      return new Response(null,{status:fail?500:200});
    }) as typeof fetch;
    expect((await handler(request())).status).toBe(503);
    expect(db.seen(monitorId,checkId)).toBe(false);
    await Bun.sleep(2100);
    fail=false;
    expect((await handler(request())).status).toBe(204);
    expect(db.seen(monitorId,checkId)).toBe(true);
  }finally{
    globalThis.fetch=originalFetch;db.close();
  }
});
test('unknown domain release is handled cleanly',async()=>{
  const db=new Store(':memory:');
  try{
    db.begin('user','t');
    const api={run:async()=>{throw Error('unexpected call')}} as unknown as Monid;
    const answer=await monitor(api,db,'user','unknown.com','release','https://example.com',AbortSignal.timeout(1000));
    expect(answer).toBe('No watch for unknown.com.');
  }finally{db.close()}
});
test('watch poller sends one alert for a meaningful change and skips playground chats',async()=>{
  const db=new Store(':memory:');
  const originalFetch=globalThis.fetch;
  try{
    db.begin('user','turn');db.watch('user',monitorId,'klaviyo.com','price');
    const playgroundId=crypto.randomUUID();
    db.begin('mcp:playground:x','turn');db.watch('mcp:playground:x',playgroundId,'vercel.com','price');
    const calls:{name:string;monitorId?:string}[]=[];
    const api={run:async(name:string,input:{pathParams?:{monitorId?:string}})=>{
      calls.push({name,monitorId:input.pathParams?.monitorId});
      const output=name==='checks'
        ? {success:true,data:[{id:checkId,monitorId,status:'completed',summary:{changed:1}}]}
        : {success:true,data:{id:checkId,monitorId,status:'completed',summary:{changed:1},pages:[{url:'https://klaviyo.com/pricing',status:'changed',judgment:{meaningful:true,reason:'Free tier cut'}}]}};
      return {output,receipt:{provider:'firecrawl',runId:'r',cost:0,http:200,status:'COMPLETED'}};
    }} as unknown as Monid;
    const sent:string[]=[];
    globalThis.fetch=(async(url:string|URL|Request,init?:RequestInit)=>{
      if(!String(url).includes('onkeiki'))throw Error('unexpected fetch');
      sent.push(String(init?.body));
      return new Response(null,{status:200});
    }) as typeof fetch;
    const stop=startWatchPoller(api,db,'key',60_000);
    try{
      for(let i=0;i<100&&!db.seen(monitorId,checkId);i++)await Bun.sleep(20);
      expect(db.seen(monitorId,checkId)).toBe(true);
      expect(sent.length).toBe(1);
      expect(sent[0]).toContain('RIVAL ALERT · klaviyo.com');
      expect(sent[0]).toContain('Free tier cut');
      expect(calls.some(c=>c.monitorId===playgroundId)).toBe(false);
    }finally{stop();}
  }finally{
    globalThis.fetch=originalFetch;db.close();
  }
});
test('non-active monitor is released if creation is not usable',async()=>{
  const db=new Store(':memory:');
  try{
    db.begin('user','t');
    const calls:string[]=[];
    const api={run:async(name:string)=>{
      calls.push(name);
      if(name==='create')return {output:{success:true,data:{id:monitorId,status:'paused'}},receipt:{provider:'firecrawl',runId:'r1',cost:0,http:200,status:'COMPLETED'}};
      return {output:{success:true},receipt:{provider:'firecrawl',runId:'r2',cost:0,http:200,status:'COMPLETED'}};
    }} as unknown as Monid;
    let error:Error|undefined;
    try{await monitor(api,db,'user','klaviyo.com','watch','https://example.com',AbortSignal.timeout(1000));}
    catch(err){error=err as Error;}
    expect(error?.message).toBe('Monitor was not active');
    expect(calls).toEqual(['create','release']);
    expect(db.list('user')).toEqual([]);
  }finally{db.close()}
});
