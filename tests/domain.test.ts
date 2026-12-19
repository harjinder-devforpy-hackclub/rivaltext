import { expect, test } from 'bun:test';
import { normalize, domainIn, brand } from '../src/utils/domain';
import { createAgentLoop } from '../src/server';
import { Store } from '../src/db';
import type { Config } from '../src/config';
import { Monid } from '../src/monid';

test('canonical host and brand',()=>{
  expect(domainIn('Please scout https://WWW.Klaviyo.com/pricing?plan=1.')).toBe('klaviyo.com');
  expect(brand('app.notebook.co.uk')).toBe('notebook');
});
test('local agent loop saves history and stays free by default',async()=>{
  const cfg={MONID_API_KEY:'test',KEIKI_API_KEY:'',KEIKI_SIGNING_SECRET:'',FIRECRAWL_WEBHOOK_SECRET:'',LLM_MODEL:'',LLM_PROVIDER:'anthropic',LLM_API_KEY:'',LLM_BASE_URL:'',PUBLIC_URL:'',DB_PATH:':memory:',PORT:3000,ALLOW_PAID_RUNS:false,ALLOW_MONITORS:false,modelKey:'',missingModel:'ANTHROPIC_API_KEY and LLM_MODEL'} as Config;
  const db=new Store(':memory:');
  try{
    const loop=createAgentLoop(cfg,db,new Monid(false,false),{run:async(_chat,text)=>`noted:${text}`});
    const signal=AbortSignal.timeout(1000);
    expect(await loop('chat','context','I run a Shopify email app.',signal)).toBe('noted:I run a Shopify email app.');
    expect(db.history('chat')).toEqual([
      {role:'user',content:'I run a Shopify email app.'},
      {role:'assistant',content:'noted:I run a Shopify email app.'},
    ]);
  }finally{db.close()}
});
test('reject non-public and ambiguous inputs',()=>{
  for(const s of ['127.0.0.1','[::1]','me@example.com','https://foo.com@bar.com','ftp://test.com','127.0.0.1.nip.io','x.local','broken..com','example.com:8080','-x.com','foo.com\\@bad.com']) expect(()=>normalize(s)).toThrow();
});
