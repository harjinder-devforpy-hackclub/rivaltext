import { z } from 'zod';
import { localEnv } from './config';
import { monidCall } from './utils/logger';

export const endpoints = {
  pricing:['firecrawl','/scrape','POST',0.002],
  create:['firecrawl','/monitors/create','POST',0.004],
  checks:['firecrawl','/monitors/{monitorId}/checks','GET',0],
  detail:['firecrawl','/monitors/{monitorId}/checks/{checkId}','GET',0],
  pause:['firecrawl','/monitors/{monitorId}/pause','PATCH',0],
  release:['firecrawl','/monitors/{monitorId}/release','DELETE',0],
  seo:['ahrefs','/site-explorer/metrics','GET',0.03],
  ads:['scrapecreators','/facebook-ads/company-ads','GET',0.002],
  reddit:['litescrape','/reddit/search','GET',0.0002],
  jobs:['crawl4ai','/linkedin/jobs','POST',0.0002],
  stack:['dataforseo','/domain/domain-technologies','POST',0.012],
  search:['tinyfish','/free/search','GET',0],
} as const;
export type Service = keyof typeof endpoints;
export type Input = Partial<Record<'body'|'queryParams'|'pathParams',Record<string,unknown>>>;
const identity=z.object({provider:z.string(),endpoint:z.string()});
const section=z.looseObject({required:z.array(z.string()).optional(),properties:z.record(z.string(),z.unknown()).optional()});
const inspection=identity.extend({method:z.string(),input:z.object({body:section.optional(),pathParams:section.optional(),queryParams:section.optional()}),price:z.looseObject({type:z.string(),amount:z.object({value:z.number().nonnegative(),currency:z.literal('USD')})})});
export type Inspection=z.infer<typeof inspection>;
const job=z.object({runId:z.string().min(1),status:z.string(),output:z.unknown().optional(),providerResponse:z.object({httpStatus:z.number()}).nullish(),cost:z.object({value:z.number().nonnegative(),currency:z.literal('USD')}).nullish(),billing:z.object({reportedCost:z.object({unit:z.enum(['MICRO_DOLLAR','CENT','DOLLAR']),currency:z.literal('USD'),value:z.number().int().nonnegative()}).nullish()}).nullish()});
export type Receipt={provider:string;runId:string;cost:number|null;http:number;status:string};
export type Result={receipt:Receipt;output:unknown};
export function unwrap(result:Result):unknown {
  if(result.receipt.status!=='COMPLETED'||result.receipt.http<200||result.receipt.http>=300)throw Error('Provider request failed');
  const data=result.output;
  if(data && typeof data==='object' && 'success' in data && data.success===false)throw Error('Provider declined');
  return data;
}
export function validateInput(info:Inspection,input:Input){
  for(const part of ['body','pathParams','queryParams'] as const){
    const spec=info.input[part];const supplied=input[part];
    if(!spec){if(supplied)throw Error('Unexpected parameter group');continue;}
    if(spec.required?.some(k=>!Object.hasOwn(supplied??{},k)))throw Error('Missing parameter');
    for(const [name,value] of Object.entries(supplied??{})){
      const props=spec.properties;
      if(!props || !Object.hasOwn(props,name))throw Error('Unknown field');
      const field=z.object({type:z.string().optional(),enum:z.array(z.unknown()).optional(),const:z.unknown().optional(),minimum:z.number().optional(),maximum:z.number().optional(),maxLength:z.number().optional()}).parse(props[name]);
      const type=Array.isArray(value)?'array':typeof value;
      if(field.type && (field.type==='integer'?!Number.isInteger(value):type!==field.type))throw Error('Invalid field type');
      if((field.enum&&!field.enum.includes(value))||(field.const!==undefined&&field.const!==value))throw Error('Invalid option');
      if(typeof value==='number'&&(value<(field.minimum??-Infinity)||value>(field.maximum??Infinity)))throw Error('Outside range');
      if(typeof value==='string'&&value.length>(field.maxLength??Infinity))throw Error('Value too long');
    }
  }
}
export class Monid {
  #key:string;
  constructor(private paid=false, private recurring=false, key?: string){
    if(key!==undefined){this.#key=key.trim();return;}
    try { this.#key = localEnv().MONID_API_KEY?.trim() ?? ''; } catch { this.#key = ''; }
  }
  // retry=false for POST /run: a repeated submit can start a second paid run.
  private async request(path:string,body?:object,signal=AbortSignal.timeout(12000),allowJob=false,retry=true){
    if(!this.#key)throw Error('Missing MONID_API_KEY');
    const retryable=new Set([429,500,502,503,504]);
    let lastError:unknown;
    for(let attempt=0;attempt<3;attempt++){
      const attemptSignal=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
      try{
        const response=await fetch('https://api.monid.ai/v1'+path,{method:body?'POST':'GET',redirect:'error',signal:attemptSignal,headers:{Authorization:`Bearer ${this.#key}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
        if(!response.ok){
          if(retry&&retryable.has(response.status)&&attempt<2){await response.body?.cancel();await this.backoff(attempt);continue;}
          if(!allowJob)throw Error(`Monid HTTP ${response.status}`);
        }
        let data:unknown;
        try { data=await response.json(); } catch { throw Error('Monid returned an invalid response'); }
        return {data,http:response.status};
      }catch(error){
        if(error instanceof Error&&/^Monid HTTP (?!429|50[0234])/.test(error.message))throw error;
        if(!retry)throw error;
        if(error instanceof Error&&error.message==='Monid HTTP 429'){lastError=error;}
        if(signal.aborted)throw error;
        lastError=error;
        if(attempt===2)throw error instanceof Error?error:Error('Monid unavailable');
        await this.backoff(attempt);
      }
    }
    throw lastError instanceof Error?lastError:Error('Monid unavailable');
  }
  private async backoff(attempt:number){
    await Bun.sleep(Math.min(1200,250*2**attempt)+Math.floor(Math.random()*150));
  }
  async discover(query:string,signal?:AbortSignal){
    const parsed=z.object({results:z.array(identity)}).safeParse((await this.request('/discover',{query},signal)).data);
    if(!parsed.success)throw Error('Unexpected Monid discovery response');
    return parsed.data.results;
  }
  async inspect(provider:string,endpoint:string,signal?:AbortSignal){
    const parsed=inspection.safeParse((await this.request('/inspect',{provider,endpoint},signal)).data);
    if(!parsed.success)throw Error('Unexpected Monid inspection response');
    const info=parsed.data;
    if(info.provider!==provider || info.endpoint!==endpoint)throw Error('Endpoint mismatch');return info;
  }
  async balance(){return z.record(z.string(),z.unknown()).parse((await this.request('/wallet/balance')).data);}
  private async poll(runId:string,signal:AbortSignal){return this.request('/runs/'+encodeURIComponent(runId),undefined,signal,true);}
  async run(name:Service,input:Input,cancel?:AbortSignal){
    const [provider,endpoint,method,cap]=endpoints[name];
    if(name==='create'&&!this.recurring)throw Error('Recurring checks are disabled');
    if(cap>0&&!this.paid)throw Error('Paid runs disabled');
    const signal=AbortSignal.any([AbortSignal.timeout(20000),...(cancel?[cancel]:[])]);
    const info=await this.inspect(provider,endpoint,signal);
    if(info.method!==method)throw Error('Method changed');
    const expected=name==='pricing'?'TIERED':name==='seo'?'PER_RESULT':'PER_CALL';
    if(info.price.type!==expected)throw Error('Billing model changed');
    return this.execute(info,input,cap,signal);
  }
  async lookup(info:Inspection,input:Input,signal:AbortSignal){
    if(!this.paid||info.method!=='GET'||info.price.type!=='PER_CALL'||info.price.flatFee)throw Error('Lookup blocked');
    return this.execute(info,input,0.05,signal);
  }
  private async execute(info:Inspection,input:Input,maxCost:number,signal:AbortSignal):Promise<Result>{
    const started=Date.now();
    const {provider,endpoint}=info;
    try{
      if(info.price.amount.value>maxCost||maxCost>0.05||info.price.flatFee)throw Error('Price exceeds limit');
      validateInput(info,input);
      // Never resubmit a run. Only GET requests can repeat. Do not retry without maxCost.
      let response=await this.request('/run',{provider,endpoint,input,maxCost},signal,true,false);
      if(response.http<200||response.http>=300){
        const detail=response.data && typeof response.data==='object' && 'message' in response.data && typeof response.data.message==='string' ? response.data.message : `Monid HTTP ${response.http}`;
        throw Error(detail.slice(0,200));
      }
      const idResult=z.object({runId:z.string().min(1)}).safeParse(response.data);
      if(!idResult.success)throw Error('Monid did not return a run id');
      const id=idResult.data.runId;
      let state=z.object({status:z.string().optional()}).safeParse(response.data).data?.status;
      const final=['COMPLETED','BLOCKED','FAILED','TIMED_OUT','STOPPED','CANCELLED'];
      if(response.http===202){
        while(!state||!final.includes(state)){
          signal.throwIfAborted(); await Bun.sleep(550); signal.throwIfAborted();
          response=await this.poll(id,signal);
          if(response.http<200||response.http>=300)throw Error(`Monid HTTP ${response.http}`);
          state=job.safeParse(response.data).data?.status;
        }
      }
      const runResult=job.safeParse(response.data);
      if(!runResult.success)throw Error('Monid returned an unexpected run result');
      const run=runResult.data;
      if(run.runId!==id||!final.includes(run.status))throw Error('Unexpected run');
      const legacy = run.billing?.reportedCost;
      const cost = run.cost ? Math.round(run.cost.value * 1_000_000) : legacy ? legacy.value * ({ MICRO_DOLLAR: 1, CENT: 10_000, DOLLAR: 1_000_000 })[legacy.unit] : null;
      const http=run.providerResponse?.httpStatus??response.http;
      monidCall({provider,endpoint,status:run.status,http,latencyMs:Date.now()-started,costMicro:cost,runId:id});
      return {output:run.output,receipt:{runId:id,http,status:run.status,cost,provider}};
    }catch(error){
      monidCall({provider,endpoint,status:'ERROR',http:null,latencyMs:Date.now()-started,costMicro:null});
      throw error;
    }
  }
}
