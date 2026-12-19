import type { LanguageModel } from 'ai';
import { analyze } from '../prompts';
import { type Monid,unwrap,type Input } from '../monid';
import { normalize,brand } from '../utils/domain';

// Limit automatic fallback to fixed-price public read operations. Never hand a model execution credentials.
async function planLookup(api:Monid,raw:string,question:string,signal:AbortSignal){
  const domain=normalize(raw);
  const topic=/\bsec\b|filings?/i.test(question)?'SEC filings':/github|releases?/i.test(question)?'GitHub releases':/\bg2\b/i.test(question)?'G2 reviews':question.slice(0,100);
  const candidates=await api.discover(topic,signal);
  const terms=topic.toLowerCase().split(/\W+/).filter(s=>s.length>=2&&!['the','find','for','their','show','about'].includes(s));
  for(const item of candidates.slice(0,5)){
    const route=(item.provider+' '+item.endpoint).toLowerCase();
    if(!terms.some(t=>route.includes(t))||!/search|reviews?|filings?|releases?|posts?|news|metrics|company/i.test(route)||/send|publish|create|delete|remove|monitor|webhook|account|people|contact|email|password|phone|token/i.test(route))continue;
    let info;
    try{info=await api.inspect(item.provider,item.endpoint,signal);}catch{continue;}
    if(info.method!=='GET'||info.input.body||info.price.type!=='PER_CALL'||info.price.amount.value>0.05||info.price.flatFee)continue;
    const input:Input={};let matches=false,valid=true;
    for(const part of ['queryParams','pathParams'] as const){
      const spec=info.input[part]; if(!spec)continue;
      const fields=Object.keys(spec.properties??{});
      const key=fields.find(k=>['domain','target','companyName','q','query','keyword','search'].includes(k));
      if(spec.required?.some(n=>n!==key&&n!=='limit'))valid=false;
      if(key){matches=true;input[part]={[key]:['domain','target'].includes(key)?domain:brand(domain)};}
      if(fields.includes('limit'))input[part]={...input[part],limit:5};
    }
    if(!valid||!matches)continue;
    // Return immediately: only one paid lookup, even when a result is empty.
    return {info,input};
  }
  return null;
}
export async function monid_discover_and_run(api:Monid,model:LanguageModel,domain:string,question:string,signal:AbortSignal){
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(20000)]);
  const plan=await planLookup(api,domain,question,deadline);
  if(!plan)return 'I found no matching read-only source within the $0.05 limit.';
  const result=await api.lookup(plan.info,plan.input,deadline);
  return analyze(model,`Answer the question about ${domain} with evidence from ${plan.info.provider}.`,{question,data:unwrap(result)},signal);
}
