import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { z } from 'zod';

const required = z.string().trim().min(1);
const flag = z.enum(['true','false']).default('true').transform(x => x === 'true');
const schema = z.object({
  MONID_API_KEY: required,
  KEIKI_API_KEY: z.string().trim().default(''),
  KEIKI_SIGNING_SECRET: z.string().trim().default(''),
  LLM_MODEL: z.string().trim().default(''),
  LLM_PROVIDER: z.string().trim().toLowerCase().default('').transform(value => value || 'nvidia'),
  LLM_API_KEY: z.string().trim().default(''),
  LLM_BASE_URL: z.union([z.literal(''), z.url({ protocol: /^https$/ }).transform(url => url.replace(/\/$/, ''))]).default(''),
  PUBLIC_URL: z.union([z.literal(''), z.url({ protocol: /^https$/ }).refine(url => new URL(url).origin === url.replace(/\/$/, '')).transform(url => new URL(url).origin)]).default(''),
  DB_PATH: required.default('rivaltext.sqlite'), PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  ALLOW_PAID_RUNS: flag, ALLOW_MONITORS: flag,
});
export function localEnv() {
  try { return parseEnv(readFileSync('.env','utf8')); }
  catch { throw Error('Cannot read local .env'); }
}
export function config() {
  let env: Record<string, string | undefined>;
  try { env = localEnv(); }
  catch { throw Error('Missing .env file.\nCopy .env.example to .env and fill MONID_API_KEY.'); }
  const result = schema.safeParse(env);
  if (!result.success) {
    const names = result.error.issues.map(i => i.path.join('.')).filter(Boolean).join(', ');
    throw Error(`Missing or invalid settings: ${names}\nOpen .env.example, fill these values in .env, then run again.`);
  }
  const provider = result.data.LLM_PROVIDER;
  const keys = new Map([['nvidia','NVIDIA_API_KEY'], ['google','GOOGLE_GENERATIVE_AI_API_KEY'], ['openai','OPENAI_API_KEY'], ['anthropic','ANTHROPIC_API_KEY']]);
  const keyName = keys.get(provider);
  if (provider === 'nvidia' && !result.data.LLM_MODEL) result.data.LLM_MODEL = 'qwen/Qwen4-35B-A3B';
  const genericKey = env.LLM_API_KEY?.trim() || '';
  const modelKey = keyName ? (env[keyName]?.trim() || genericKey) : genericKey;
  const missingModel = keyName
    ? [!modelKey && `${keyName} or LLM_API_KEY`, !result.data.LLM_MODEL && 'LLM_MODEL'].filter(Boolean).join(' and ')
    : 'LLM_PROVIDER (nvidia, anthropic, openai or google)';
  return {...result.data, modelKey, missingModel};
}
export type Config = ReturnType<typeof config>;
export function loadConfigOrExit(): Config {
  try { return config(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : 'Missing or invalid .env settings');
    process.exit(1);
  }
}
