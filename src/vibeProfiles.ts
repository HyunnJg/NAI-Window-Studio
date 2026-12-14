import { type Provider, isProvider, validModelId } from './recipeAssistant';
import { parseExtraBody, serviceTiers } from './vibeOptions';
import { compatibleConnection, type CompatibleConnection } from './vibeConnection';

export type Purpose = 'draft' | 'review';
export type Task = Purpose | 'probe' | 'revision';
export interface Rates { input: number; output: number }
export interface Profile {
  connection?: CompatibleConnection;
  fromCatalog?: true;
  name: string;
  provider: Provider;
  model: string;
  tier: string;
  extraBody: string;
  rates?: Rates;
}

export interface Usage {
  model?: string;
  input?: number;
  output?: number;
  cached?: number;
  reported?: number;
  estimated?: number;
}
export const metrics = ['input', 'output', 'cached', 'reported', 'estimated'] as const;
export type MonthRow = {
  month: string;
  task: Task;
  provider: Provider;
  model: string;
  calls: number;
} & Record<typeof metrics[number], { sum: number; count: number }>;

export interface CatalogModel { id: string; images?: boolean; tools?: boolean }
export type CatalogReply = { ok: true; models: CatalogModel[]; partial: boolean }
  | { ok: false };

export function safeModel(id: unknown, provider: Provider): id is string {
  return typeof id === 'string' && validModelId(id, provider) &&
    !/^(?:sk-|pst-|AIza|ya29\.|ghp_|github_pat_)/i.test(id);
}

export function validRates(rates: unknown): rates is Rates {
  if (!rates || typeof rates !== 'object') return false;
  const { input, output } = rates as Rates;
  return [input, output].every(n => Number.isFinite(n) && n >= 0 && n <= 1e6);
}

// Rebuild from permitted fields only. Profiles never include provider credentials or prompts.
export function profileOf(value: unknown, allowPendingModel = false): Profile | undefined {
  if (!value || typeof value !== 'object') return;
  const { name, provider, model, tier, extraBody, rates } = value as Profile;
  if (typeof name !== 'string' || !name.trim() || name.length > 48 ||
      !isProvider(provider) || (!safeModel(model, provider) &&
        !(allowPendingModel && provider === 'compatible' && model === '')) ||
      (tier !== '' && !serviceTiers(provider, model).includes(tier)) ||
      (rates !== undefined && !validRates(rates))) return;
  try { parseExtraBody(provider, extraBody); } catch { return; }
  const connection = provider === 'compatible' ? compatibleConnection((value as Profile).connection) : undefined;
  if (provider === 'compatible' && !connection) return;
  return { name: name.trim(), provider, model, tier, extraBody,
    ...(connection && { connection }),
    ...(connection && model && (value as Profile).fromCatalog === true && { fromCatalog:true }),
    ...(rates && { rates: { input: rates.input, output: rates.output } }) };
}

export function readProfiles(raw: string | null): Profile[] {
  try {
    const list = JSON.parse(raw || '[]');
    if (Array.isArray(list)) return list.flatMap(item => profileOf(item) ?? []);
  } catch { /* Keep the legacy settings usable. */ }
  return [];
}
