const privateSuffix = /(?:^|\.)(?:localhost|local|internal|localdomain|invalid|test|example|home|lan|arpa|onion|nip\.io|sslip\.io)$/i;
export function normalize(raw: string): string {
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw Error('Invalid public domain');
  const value = raw.trim().replace(/^https?:\/\//i, '');
  const host = value.split(/[/?#]/, 1)[0]?.toLowerCase().replace(/^www\./, '') ?? '';
  if (host.length > 253 || /[\s\\]/.test(value) || privateSuffix.test(host) ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) throw Error('Invalid public domain');
  return host;
}
export function publicHostname(host: string): boolean {
  try { normalize(host); return true; } catch { return false; }
}
export function domainIn(text: string) {
  for (const word of text.split(/\s+/)) {
    if (!word.includes('.')) continue;
    try { return normalize(word.replace(/^[<(]+|[>),.!?;]+$/g, '')); } catch { continue; }
  }
}
export function brand(domain: string) {
  const parts = normalize(domain).split('.');
  return parts.at(/\.(?:co|com|net|org)\.[a-z]{2}$/.test(domain) ? -3 : -2) ?? parts[0]!;
}
