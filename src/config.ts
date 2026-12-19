import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { publicHostname } from './utils/domain';

const required = z.string().trim().min(1, 'Add a value to .env');
const flag = z.enum(['true', 'false']).default('true').transform(x => x === 'true');
const publicUrl = z.union([
  z.literal(''),
  z.url({ protocol: /^https$/ }).refine(value => {
    try {
      const url = new URL(value);
      return publicHostname(url.hostname) && url.origin === value.replace(/\/$/, '');
    } catch { return false; }
  }, 'Use a public HTTPS URL like https://your-tunnel.example'),
]).default('').transform(value => value ? new URL(value).origin : '');
const schema = z.object({
  MONID_API_KEY: required,
  KEIKI_API_KEY: z.string().trim().default(''),
  KEIKI_SIGNING_SECRET: z.string().trim().default(''),
  FIRECRAWL_WEBHOOK_SECRET: z.string().trim().default(''),
  PUBLIC_URL: publicUrl,
  LLM_MODEL: z.string().trim().default(''),
  LLM_PROVIDER: z.string().trim().toLowerCase().default('nvidia').transform(value => value || 'nvidia')
    .refine(value => ['nvidia', 'google', 'openai', 'anthropic'].includes(value), 'Use nvidia, google, openai or anthropic'),
  LLM_API_KEY: z.string().trim().default(''),
  LLM_BASE_URL: z.union([z.literal(''), z.url({ protocol: /^https$/ }).transform(url => url.replace(/\/$/, ''))]).default(''),
  DB_PATH: z.string().trim().default('').transform(value => value || 'rivaltext.sqlite'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  ALLOW_PAID_RUNS: flag,
  ALLOW_MONITORS: flag,
});

const envNames = [
  'MONID_API_KEY', 'KEIKI_API_KEY', 'KEIKI_SIGNING_SECRET', 'FIRECRAWL_WEBHOOK_SECRET', 'PUBLIC_URL',
  'LLM_PROVIDER', 'LLM_MODEL', 'LLM_API_KEY', 'LLM_BASE_URL', 'NVIDIA_API_KEY', 'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'DB_PATH', 'PORT', 'ALLOW_PAID_RUNS', 'ALLOW_MONITORS',
] as const;

export function localEnv() {
  let text: string;
  try { text = readFileSync('.env', 'utf8'); }
  catch { throw Error('Missing .env file.\nCopy .env.example to .env and fill MONID_API_KEY.'); }
  let env: Record<string, string | undefined>;
  try { env = parseEnv(text); }
  catch { throw Error('Invalid .env file.\nUse one KEY=value per line, then run again.'); }
  for (const name of envNames) {
    const value = process.env[name];
    if (value === undefined || value === '') continue;
    if (name === 'PORT' && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)) continue;
    env[name] = value;
  }
  return env;
}

export function parseConfig(env: Record<string, string | undefined>) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const details = [...new Set(result.error.issues.map(issue => `${issue.path.join('.') || 'setting'}: ${issue.message}`))].slice(0, 5).join('\n');
    throw Error(`Invalid .env settings:\n${details}\nOpen .env.example, fill these values in .env, then run again.`);
  }
  const provider = result.data.LLM_PROVIDER;
  const keys = new Map([['nvidia', 'NVIDIA_API_KEY'], ['google', 'GOOGLE_GENERATIVE_AI_API_KEY'], ['openai', 'OPENAI_API_KEY'], ['anthropic', 'ANTHROPIC_API_KEY']]);
  const keyName = keys.get(provider);
  if (provider === 'nvidia' && !result.data.LLM_MODEL) result.data.LLM_MODEL = 'qwen/Qwen4-35B-A3B';
  const genericKey = env.LLM_API_KEY?.trim() || '';
  const modelKey = keyName ? (env[keyName]?.trim() || genericKey) : genericKey;
  const missingModel = keyName
    ? [!modelKey && `${keyName} or LLM_API_KEY`, !result.data.LLM_MODEL && 'LLM_MODEL'].filter(Boolean).join(' and ')
    : 'LLM_PROVIDER (nvidia, anthropic, openai or google)';
  return { ...result.data, modelKey, missingModel };
}
export type Config = ReturnType<typeof parseConfig>;
export function config(): Config {
  return parseConfig(localEnv());
}
export function loadConfigOrExit(): Config {
  try { return config(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : 'Missing or invalid .env settings');
    process.exit(1);
  }
}
