import { localEnv } from '../config';

export function redact(text: string) {
  let safe = text.replace(/Bearer\s+\S+/gi,'Bearer [redacted]');
  let env: Record<string, string | undefined> = {};
  try { env = Object.fromEntries(Object.entries(localEnv())); } catch { /* no .env is fine for tests and redaction */ }
  for (const [name,value] of Object.entries(env)) {
    if (value && /KEY|SECRET|TOKEN|PASSWORD/i.test(name)) safe = safe.replaceAll(value,'[redacted]');
  }
  return safe;
}
// Do not accept request bodies, provider errors or model inputs as log fields.
export function log(event:string, status?:number) {
  console.info(JSON.stringify({time:new Date().toISOString(),event:redact(event),status}));
}
export function monidCall(event:{provider:string;endpoint:string;status:string;http:number|null;latencyMs:number;costMicro:number|null;runId?:string}) {
  const cost=event.costMicro==null?'unknown':`$${(event.costMicro/1_000_000).toFixed(6)}`;
  console.info(`[monid] ${event.provider} ${event.endpoint} ${event.status} http=${event.http??'-'} ${event.latencyMs}ms ${cost}${event.runId?` run=${event.runId}`:''}`);
}
