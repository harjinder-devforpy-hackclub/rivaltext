import {test,expect} from 'bun:test';
import {createKeikiHandler} from '@onkeiki/ai-sdk';
import {routes,watchIntent} from '../src/server';
import {Store} from '../src/db';
import {firecrawl,parseHint,verifiedReason} from '../src/webhooks/firecrawl';
import {Monid} from '../src/monid';
import {creation} from '../src/tools/monitor';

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
    expect(verify()).toBe('Price changed');expect(db.claim(monitorId,checkId)).toBe(true);
    db.delivered(monitorId,checkId);expect(db.claim(monitorId,checkId)).toBe(false);
    expect(db.change('other',monitorId,'paused')).toBe(false);db.change('user',monitorId,'paused');
    expect(db.claim(monitorId,crypto.randomUUID())).toBe(false);
  }finally{db.close()}
});
test('daily pricing request and explicit watch management',()=>{
  expect(watchIntent('Watch their pricing page daily and give me 3 angles')).toBe('watch');
  expect(watchIntent('Do not watch their pricing')).toBeUndefined();
  expect(watchIntent('pause klaviyo.com')).toBe('pause');
  expect(creation('klaviyo.com','https://example.com','Price').body.targets[0]?.urls).toEqual(['https://klaviyo.com/pricing']);
});
