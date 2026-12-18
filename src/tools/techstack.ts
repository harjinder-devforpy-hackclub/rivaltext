import { type Monid,unwrap } from '../monid';
import { normalize } from '../utils/domain';
import { analyze } from '../prompts';
import type { LanguageModel } from 'ai';
export async function techstack(api:Monid,model:LanguageModel,domain:string,signal:AbortSignal){
  const result=await api.run('stack',{body:{target:normalize(domain)}},signal);
  return analyze(model,`List technologies observed on ${domain}, grouped by use. Give one implication.`,unwrap(result),signal);
}
