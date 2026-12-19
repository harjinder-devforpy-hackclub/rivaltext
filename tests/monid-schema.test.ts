import {test,expect} from 'bun:test';
import {Monid,endpoints,validateInput,type Service,type Input} from '../src/monid';
import {inputs} from '../src/tools/scout';
import {cardFor} from '../src/tools/report';

test('all five signal lines fit in a message',()=>{
  const long='word '.repeat(120);
  const card=cardFor('a'.repeat(253),{pricing:long,seo:long,ads:long,reddit:long,jobs:'Unavailable'});
  expect(card.length).toBeLessThan(1200);expect(card).toContain('Hiring: Unavailable');
});
if(process.env.LIVE_INSPECT==='1'){
  const api=new Monid();
  const pathParams={monitorId:crypto.randomUUID()};
  const requests:Record<Service,Input>={...inputs('klaviyo.com'),stack:{body:{target:'klaviyo.com'}},search:{queryParams:{query:'OpenAI latest model',domain_type:'web',language:'en',location:'US'}},create:{body:{name:'Pricing',schedule:{text:'daily',timezone:'UTC'},targets:[{type:'scrape',urls:['https://klaviyo.com/pricing']}],goal:'Price changes',judgeEnabled:true,webhook:{url:'https://example.com/webhooks/firecrawl'}}},checks:{pathParams,queryParams:{limit:10}},detail:{pathParams:{...pathParams,checkId:crypto.randomUUID()}},pause:{pathParams,body:{status:'paused'}},release:{pathParams}};
  for(const key of Object.keys(endpoints) as Service[]){
    test(`inspect ${key}`,async()=>{
      const [provider,endpoint,method,max]=endpoints[key];
      const info=await api.inspect(provider,endpoint);
      expect(info.method).toBe(method);expect(info.price.amount.value).toBeLessThanOrEqual(max);
      validateInput(info,requests[key]);
    },15000);
  }
}
