import { redact } from './logger';

export function rawError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name || 'Unknown error';
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const value = error as { message?: unknown; error?: unknown; code?: unknown };
    if (typeof value.message === 'string' && value.message.trim()) return value.message;
    if (typeof value.error === 'string' && value.error.trim()) return value.error;
    if (typeof value.code === 'string' && value.code.trim()) return value.code;
  }
  return 'Unknown error';
}

export function logReason(error: unknown): string {
  const message = redact(rawError(error)).replace(/\s+/g, ' ').trim();
  return message.slice(0, 220) || 'Unknown error';
}

export function userMessage(error: unknown, fallback: string): string {
  const message = rawError(error);
  if (/abort|timed? ?out|timeout/i.test(message)) return 'The request timed out. Try again in a moment.';
  if (/sqlite|database|storage|disk|readonly|read-only|locked/i.test(message)) return 'Local storage failed. Check the database folder and try again.';
  if (/\b401\b|unauthorized|invalid api key|missing monid_api_key|missing .*key/i.test(message)) return 'A required API key is missing or invalid. Check .env and try again.';
  if (/\b403\b|forbidden|rejected delivery/i.test(message)) return 'A provider rejected the request. Check API keys and permissions.';
  if (/\b429\b|rate limit|too many requests|quota/i.test(message)) return 'A provider is busy or out of quota. Wait a moment and try again.';
  if (/\b5\d\d\b|unreachable|network|fetch failed|econn|enotfound/i.test(message)) return 'A provider is unavailable right now. Try again in a moment.';
  if (/invalid (?:public )?domain|invalid url/i.test(message)) return 'That domain is not valid. Send a public domain like example.com.';
  return fallback;
}

export function errorResponse(error: unknown): { error: string } {
  return { error: userMessage(error, 'Request failed. Try again.') };
}
