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
test('local agent loop saves context and stays free by default',async()=>{
  const cfg={MONID_API_KEY:'test',KEIKI_API_KEY:'',KEIKI_SIGNING_SECRET:'',LLM_MODEL:'',LLM_PROVIDER:'anthropic',PUBLIC_URL:'',DB_PATH:':memory:',PORT:3000,ALLOW_PAID_RUNS:false,ALLOW_MONITORS:false,modelKey:'',missingModel:'ANTHROPIC_API_KEY and LLM_MODEL'} as Config;
  const db=new Store(':memory:');
  try{
    const loop=createAgentLoop(cfg,db,new Monid(false,false));
    const signal=AbortSignal.timeout(1000);
    expect(await loop('chat','context','I run a Shopify email app.',signal)).toContain('Saved');
    expect(db.profile('chat')).toBe('a Shopify email app');
    expect(await loop('chat','report','report',signal)).toContain('No report saved');
    expect(await loop('chat','domain','klaviyo.com',signal)).toContain('Paid lookups are off');
  }finally{db.close()}
});
test('reject non-public and ambiguous inputs',()=>{
  for(const s of ['127.0.0.1','[::1]','me@example.com','https://foo.com@bar.com','ftp://test.com','127.0.0.1.nip.io','x.local','broken..com','example.com:8080','-x.com','foo.com\\@bad.com']) expect(()=>normalize(s)).toThrow();
});
