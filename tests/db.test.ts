import { expect, test } from 'bun:test';
import { Store } from '../src/db';

test('deduplicates turns, snapshots and alert cap; resets only on a user reply',()=>{
  const s=new Store(':memory:');
  try{
    expect(s.begin('c','t1')).toBe(true); expect(s.begin('c','t1')).toBe(false);
    s.focus('c','Shopify email');s.save('c','klaviyo.com','Pricing: $20',123,{id:'x'});
    expect(s.latest('c','klaviyo.com')?.cost_micro_usd).toBe(123); expect(s.profile('c')).toBe('Shopify email');
    s.watch('c','m1','klaviyo.com','Pricing only');
    expect(s.claim('m1','a')).toBe(true); expect(s.claim('m1','a')).toBe(false);
    s.delivered('m1','a');expect(s.seen('m1','a')).toBe(true);expect(s.claim('m1','a')).toBe(false);
    expect(s.active('m1')?.last_check_id).toBe('a');
    expect(s.claim('m1','b')).toBe(true);expect(s.claim('m1','c')).toBe(false);
    expect(s.begin('c','t2')).toBe(true);expect(s.claim('m1','c')).toBe(true);
    s.opt('c',true,200);expect(s.begin('c','t3')).toBe(false);expect(s.claim('m1','d')).toBe(false);
    s.opt('c',false,201);expect(s.begin('c','t4')).toBe(true);
  } finally { s.close(); }
});

test('failed alert claim can be released and retried',()=>{
  const s=new Store(':memory:');
  try{
    s.begin('c','t1');s.watch('c','m1','klaviyo.com','Pricing only');
    expect(s.claim('m1','a')).toBe(true);
    expect(s.claim('m1','a')).toBe(false);
    s.release('m1','a');
    expect(s.claim('m1','a')).toBe(true);
    expect(s.claim('m1','a')).toBe(false);
    s.opt('c',true,100);
    s.release('m1','a');
    expect(s.claim('m1','a')).toBe(false);
  } finally { s.close(); }
});
