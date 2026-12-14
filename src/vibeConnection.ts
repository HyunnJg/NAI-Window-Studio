// The base includes the API prefix, never a complete invocation URL or a credential.
export interface CompatibleConnection {
  baseUrl: string;
  auth: 'none' | 'bearer';
  format: 'chat' | 'json' | 'responses';
}

export const ollamaBase = 'http://127.0.0.1:11434/v1';
export const studioBase = 'http://127.0.0.1:1234/v1';

export function compatibleConnection(value: unknown): CompatibleConnection | undefined {
  if (!value || typeof value !== 'object') return;
  const { baseUrl, auth, format } = value as CompatibleConnection;
  if (typeof baseUrl !== 'string' || baseUrl.length > 512 ||
      !/^https?:\/\/[a-z0-9.:[\]-]+(?:\/[a-z0-9._~-]+)*\/?$/i.test(baseUrl) ||
      /\/\.{1,2}(?:\/|$)/.test(baseUrl) || !['chat', 'json', 'responses'].includes(format) ||
      (auth !== 'none' && auth !== 'bearer')) return;
  try {
    const url = new URL(baseUrl);
    if (!url.hostname || url.port === '0' || url.username || url.password) return;
    // Accept only literal loopback spellings for plaintext. URL parsers also accept shortened IPv4.
    if (url.protocol === 'http:' &&
        !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(baseUrl)) return;
    return { baseUrl: url.href.replace(/\/$/, ''), format, auth };
  } catch { return; }
}
