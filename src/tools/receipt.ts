export type ReceiptMode = 'live' | 'cached' | 'free';

export const KILLED_STACK = 'Killed ~$778/mo stack (Klue + Ahrefs + Brand24 + AdSpy)';

export function formatSpend(costMicroUsd: number | null, mode: ReceiptMode = 'live') {
  if (mode === 'cached') return '$0.00 (cached)';
  if (mode === 'free' || costMicroUsd === 0) return '$0.00 (Monid Free Social / SQLite cache)';
  if (costMicroUsd == null) return 'cost unavailable via Monid';
  return `$${(costMicroUsd / 1_000_000).toFixed(4)} via Monid`;
}

export function receiptLine(costMicroUsd: number | null, mode: ReceiptMode = 'live') {
  return `Cost: ${formatSpend(costMicroUsd, mode)} · ${KILLED_STACK} · Follow-ups: $0.00`;
}

export function withReceipt(text: string, costMicroUsd: number | null, mode: ReceiptMode = 'live') {
  return `${text}\n${receiptLine(costMicroUsd, mode)}`;
}
