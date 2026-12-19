import type { LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { Config } from './config';
import { redact } from './utils/logger';

export function modelFor(c:Config):LanguageModel {
  if (c.missingModel || !c.modelKey) throw Error('AI configuration is incomplete');
  const options = { apiKey: c.modelKey };
  switch (c.LLM_PROVIDER) {
    case 'nvidia': {
      const id = c.LLM_MODEL === 'qwen/Qwen4-35B-A3B' ? c.LLM_MODEL.toLowerCase() : c.LLM_MODEL;
      const nim = createOpenAI({
        ...options, name: 'nvidia', baseURL: c.LLM_BASE_URL || 'https://integrate.api.nvidia.com/v1',
        fetch: id.toLowerCase().includes('qwen') ? qwenWithoutThinking : undefined,
      });
      return nim.chat(id);
    }
    case 'google': return createGoogleGenerativeAI(options)(c.LLM_MODEL);
    case 'openai': return createOpenAI({ ...options, ...(c.LLM_BASE_URL ? { baseURL: c.LLM_BASE_URL } : {}) })(c.LLM_MODEL);
    case 'anthropic': return createAnthropic(options)(c.LLM_MODEL);
    default: throw Error('Unsupported AI provider');
  }
}
const qwenWithoutThinking = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  if (typeof init?.body === 'string') {
    try {
      const body = JSON.parse(init.body);
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        body.chat_template_kwargs = { ...(body.chat_template_kwargs ?? {}), enable_thinking: false };
        init = { ...init, body: JSON.stringify(body) };
      }
    } catch { /* keep non-JSON bodies unchanged */ }
  }
  return fetch(input, init);
}) as typeof fetch;
export function clip(text:string,limit:number){
  if(text.length<=limit)return text;
  const cut=text.slice(0,limit);
  const boundary=Math.max(cut.lastIndexOf('\n'),cut.lastIndexOf('. '),cut.lastIndexOf('! '),cut.lastIndexOf('? '),cut.lastIndexOf('; '),cut.lastIndexOf(' '));
  return cut.slice(0,boundary>Math.floor(limit*0.6)?boundary+1:limit).trim();
}
function sanitize(text:string){
  return redact(text)
    .replace(/^#{1,6}\s+/gm,'')
    .replace(/^>\s?/gm,'')
    .replace(/[{}\[\]`*|]/g,'')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,' ')
    .replace(/[ \t]+/g,' ')
    .replace(/\n{3,}/g,'\n\n')
    .trim();
}
export function clean(text:string,limit=1199){
  return clip(sanitize(text),limit);
}
function splitLong(text:string,limit:number){
  const chunks:string[]=[];
  let rest=text.trim();
  while(rest.length>limit){
    const cut=rest.slice(0,limit);
    let boundary=Math.max(cut.lastIndexOf('\n'),cut.lastIndexOf('. '),cut.lastIndexOf('! '),cut.lastIndexOf('? '),cut.lastIndexOf('; '),cut.lastIndexOf(' '));
    // Hard-cut only when the text has no space at all; never split a word or URL that has a space before it.
    if(boundary<=0)boundary=limit-1;
    const piece=rest.slice(0,boundary+1).trim();
    if(piece)chunks.push(piece);
    rest=rest.slice(boundary+1).trim();
  }
  if(rest)chunks.push(rest);
  return chunks;
}
export function replyParts(text:string){
  const safe=sanitize(text);
  const lines=safe.split(/\n+/).map(line=>line.trim().replace(/^-\s+/,'• ')).filter(Boolean);
  if(!lines.length)return [];
  const isBullet=(line:string)=>line.startsWith('• ')||line.startsWith('- ');
  const isNumbered=(line:string)=>/^\d+[.)]\s/.test(line);
  const listLike=(lines.filter(isBullet).length>=2||lines.filter(isNumbered).length>=2);
  if(!listLike)return splitLong(clean(safe,20000),1199).filter(Boolean);
  // One block per section: title, blank line, then its bullets. Sections are joined by a blank line.
  const blocks:string[]=[];
  let title:string[]=[];
  let bullets:string[]=[];
  const flush=()=>{
    const block=[title.join('\n'),bullets.join('\n')].filter(Boolean).join('\n\n');
    if(block)blocks.push(block);
    title=[];
    bullets=[];
  };
  for(const line of lines){
    if(isBullet(line)||isNumbered(line)){
      bullets.push(line);
    }else{
      if(bullets.length)flush();
      title.push(line);
    }
  }
  flush();
  // One message per section. A section is split only when it is over the limit.
  return blocks.flatMap(block=>splitLong(block,1199)).filter(Boolean);
}
