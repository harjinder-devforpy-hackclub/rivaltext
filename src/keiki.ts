import { clean } from './prompts';

export async function push(key: string, conversationId: string, message: string, idempotencyKey: string) {
  const body = JSON.stringify({ target: { conversationId }, text: clean(message), format: 'plain' });
  for (let attempt = 0; attempt < 3; attempt++) {
    let response: Response;
    try {
      response = await fetch('https://onkeiki.com/api/v1/developer/messaging/messages', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5500), body,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      });
    } catch {
      if (attempt === 2) throw Error('Keiki is unreachable. Try again.');
      await Bun.sleep(300 * 2 ** attempt + Math.floor(Math.random() * 150));
      continue;
    }
    await response.body?.cancel().catch(() => {});
    if (response.ok) return;
    if (response.status === 401 || response.status === 403) throw Error('Keiki rejected the message. Check KEIKI_API_KEY.');
    if (response.status < 500 && response.status !== 429) throw Error(`Keiki rejected the message (HTTP ${response.status}). Check the request and try again.`);
    if (attempt === 2) break;
    const retryAfter = Number(response.headers.get('retry-after') ?? '0');
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 5) * 1000 : Math.min(1200, 300 * 2 ** attempt) + Math.floor(Math.random() * 150);
    await Bun.sleep(wait);
  }
  throw Error('Alert delivery not confirmed. Try again.');
}
