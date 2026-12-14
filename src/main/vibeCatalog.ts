import { createHash } from 'node:crypto';
import { isProvider, wrongProviderKey, type Provider } from '../recipeAssistant';
import { safeModel, type CatalogModel, type CatalogReply } from '../vibeProfiles';
import readVibeJSON from './vibeResponse';
import { compatibleConnection, type CompatibleConnection } from '../vibeConnection';

const endpoints = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
  openai: 'https://api.openai.com/v1/models',
  anthropic: 'https://api.anthropic.com/v1/models',
  openrouter: 'https://openrouter.ai/api/v1/models/user',
};

export function parseModels(provider: Provider, data: any): CatalogModel[] {
  const rows = provider === 'gemini' ? data?.models : data?.data;
  if (!Array.isArray(rows)) throw Error();
  const models = new Map<string, CatalogModel>();
  for (const row of rows) {
    const id = provider === 'gemini' && typeof row?.name === 'string'
      ? row.name.replace(/^models\//, '') : row?.id;
    if (!safeModel(id, provider)) continue;
    if (provider === 'gemini' && Array.isArray(row.supportedGenerationMethods) &&
        !row.supportedGenerationMethods.includes('generateContent')) continue;
    const item: CatalogModel = { id };
    if (provider === 'openrouter') {
      const inputs = row.architecture?.input_modalities;
      if (Array.isArray(inputs)) item.images = inputs.includes('image');
      if (Array.isArray(row.supported_parameters)) item.tools = row.supported_parameters.includes('tools');
    }
    models.set(id, item);
  }
  return [...models.values()];
}

export function modelCatalog(readKey: (provider: Provider, connection?: CompatibleConnection) => Promise<string>,
  send: typeof fetch = (url, options) => fetch(url, options), now = Date.now) {
  const cache = new Map<Provider, { identity: string; expires: number; reply: CatalogReply }>();
  const latest = new Map<Provider, symbol>();
  return async (provider: Provider, refresh: boolean, allowed: () => boolean, input?: CompatibleConnection): Promise<CatalogReply> => {
    const failed = { ok: false } as const;
    if (!allowed() || !isProvider(provider) || provider === 'vertex' || provider === 'vertexAccount') return failed;
    const connection = provider === 'compatible' ? compatibleConnection(input) : undefined;
    if (provider === 'compatible' ? !connection : input !== undefined) return failed;
    const token = Symbol();
    latest.set(provider, token);
    const current = () => latest.get(provider) === token && allowed();
    const endpoint = provider === 'compatible' ? connection!.baseUrl + '/models' : endpoints[provider];
    const noAuth = connection?.auth === 'none';
    const credential = () => noAuth ? '' : readKey(provider, connection);
    try {
      const key = await credential();
      if (!current() || (!noAuth && !key.trim()) || wrongProviderKey(provider, key)) return failed;
      const identity = createHash('sha256').update(endpoint).update('\0').update(key).digest('hex');
      const old = cache.get(provider);
      if (!refresh && old?.identity === identity && old.expires > now()) return old.reply;
      cache.delete(provider);
      const headers: Record<string,string> = noAuth ? {} : provider === 'gemini' ? { 'x-goog-api-key': key }
        : provider === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
        : { Authorization: 'Bearer ' + key };
      const models = new Map<string, CatalogModel>();
      const signal = AbortSignal.timeout(15_000);
      let cursor = '';
      for (let page = 0; page < 5; page++) {
        if (!current()) return failed;
        const url = new URL(endpoint);
        if (provider === 'gemini') url.searchParams.set('pageSize', '1000');
        if (provider === 'anthropic') url.searchParams.set('limit', '100');
        if (cursor) url.searchParams.set(provider === 'gemini' ? 'pageToken' : 'after_id', cursor);
        const response = await send(url.toString(), { headers, signal, redirect: 'error' });
        if (!response.ok || !current()) { await response.body?.cancel(); return failed; }
        const data = await readVibeJSON(response, 6 * 1024 * 1024);
        if (!current()) return failed;
        for (const item of parseModels(provider, data)) models.set(item.id, item);
        cursor = provider === 'gemini' ? data.nextPageToken :
          provider === 'anthropic' && data.has_more ? data.last_id : '';
        if (!cursor || models.size >= 2000) break;
        if (typeof cursor !== 'string' || cursor.length > 4096) return failed;
      }
      if ((!models.size && !connection) || await credential() !== key || !current()) return failed;
      const reply = { ok: true, models: [...models.values()].slice(0, 2000),
        partial: !!cursor || models.size > 2000 } as const;
      cache.set(provider, { identity, expires: now() + 300_000, reply });
      return reply;
    } catch { return failed; }
  };
}
