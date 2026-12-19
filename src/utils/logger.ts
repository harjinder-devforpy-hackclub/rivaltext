import { localEnv } from '../config';

export function redact(text: string) {
  let safe = text
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk|gho|ghp|nvapi|gsk|xoxb)-[A-Za-z0-9._-]{8,}/gi, '[redacted]')
    .replace(/((?:api[_-]?key|token|secret|password)\s*[:=]\s*)\S+/gi, '$1[redacted]');
  let env: Record<string, string | undefined> = {};
  try { env = Object.fromEntries(Object.entries(localEnv())); } catch { /* no .env is fine for tests and redaction */ }
  for (const [name, value] of Object.entries(env)) {
    if (value && /KEY|SECRET|TOKEN|PASSWORD/i.test(name)) safe = safe.replaceAll(value, '[redacted]');
  }
  return safe;
}
// Do not accept request bodies, provider errors or model inputs as log fields.
export function log(event: string, status?: number) {
  console.info(JSON.stringify({ time: new Date().toISOString(), event: redact(event).slice(0, 300), status }));
}
export function logError(event: string, error: unknown) {
  const message = error instanceof Error ? error.message || error.name : typeof error === 'string' ? error : 'Unknown error';
  console.error(JSON.stringify({ time: new Date().toISOString(), event: redact(event).slice(0, 120), error: redact(message).replace(/\s+/g, ' ').slice(0, 220) }));
}
export function monidCall(event: { provider: string; endpoint: string; status: string; http: number | null; latencyMs: number; costMicro: number | null; runId?: string }) {
  const cost = event.costMicro == null ? 'unknown' : `$${(event.costMicro / 1_000_000).toFixed(6)}`;
  console.info(`[monid] ${event.provider} ${event.endpoint} ${event.status} http=${event.http ?? '-'} ${event.latencyMs}ms ${cost}${event.runId ? ` run=${event.runId}` : ''}`);
}
