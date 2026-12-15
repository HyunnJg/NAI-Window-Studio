import { tx } from './interfaceLanguage';
import type { Usage, Rates } from './vibeProfiles';
import type { CompatibleConnection } from './vibeConnection';
export const wrongGeminiKeyMessage =
  'NovelAI 토큰 또는 다른 공급자의 키입니다. 선택한 공급자의 API 키를 입력하세요.';

export const isNovelAiToken = (value: unknown) =>
  typeof value === 'string' && /^pst-/i.test(value);

export const PROVIDERS = [
  'gemini',
  'vertex',
  'vertexAccount',
  'openai',
  'anthropic',
  'openrouter',
] as const;
// Built-ins share a key per provider. Compatible endpoints have their own address-bound stores.
export const draftProviders = [...PROVIDERS, 'compatible'] as const;
export type Provider = (typeof draftProviders)[number];
export const providerLabels: Record<Provider, string> = {
  get compatible() { return tx('OpenAI 호환 · 로컬 LLM'); },
  gemini: 'Google Gemini',
  vertex: 'Vertex AI (Express)',
  get vertexAccount() { return tx('Vertex AI (서비스 계정)'); },
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};
export const defaultModels: Record<Provider, string> = {
  compatible: '',
  gemini: 'gemini-3.8-flash',
  vertex: 'gemini-3.8-flash',
  vertexAccount: 'gemini-3.8-flash',
  openrouter: 'openai/gpt-6-luna',
  openai: 'gpt-6-luna',
  anthropic: 'claude-sonnet-5-5',
};
export function isProvider(value: unknown): value is Provider {
  return draftProviders.some((item) => item === value);
}
export function wrongProviderKey(p: Provider, key: unknown) {
  if (typeof key !== 'string') return false;
  if (key.trimStart().startsWith('{')) return p !== 'vertexAccount';
  if (isNovelAiToken(key)) return true;
  if (p === 'compatible') return /^(?:sk-ant-|sk-or-|sk-proj-|AIza|ya29\.|github_pat_|ghp_)/i.test(key);
  if (key.startsWith('sk-or-')) return p !== 'openrouter';
  if (key.startsWith('sk-ant-')) return p !== 'anthropic';
  if (key.startsWith('sk-')) return p !== 'openai';
  return key.startsWith('AIza') && p !== 'gemini' && p !== 'vertex';
}
export function validModelId(
  value: unknown,
  provider: Provider,
): value is string {
  if (typeof value !== 'string' || value.length > 128) return false;
  if (provider === 'compatible')
    return /^[a-zA-Z0-9][a-zA-Z0-9._@-]*(\/[a-zA-Z0-9][a-zA-Z0-9._@-]*)*(:[a-zA-Z0-9._-]+)?$/.test(value);
  if (provider === 'openrouter')
    return /^[a-zA-Z0-9][a-zA-Z0-9._-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*)?(:[a-zA-Z0-9_-]+)?$/.test(
      value,
    );
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value);
}
export const SHARED_INSTRUCTION_LIMIT = 4096;
export interface CutRequest {
  connection?: CompatibleConnection;
  probe?: boolean;
  rates?: Rates;
  provider?: Provider;
  model?: string;
  tier?: string;
  extraBody?: string;
  instruction: string;
  sharedInstruction?: string;
  style: string;
  characters: string[];
  target?: CutTarget;
}

export interface SuggestedCut {
  name: string;
  setting: string;
  emotion: string;
}

export type CutField = 'setting' | 'emotion';
export type CutScope = CutField | 'both';
export type CutTarget = SuggestedCut & { id: string; editable?: CutScope };

export const editScope = (target: CutTarget): CutScope =>
  target.id === 'scene-1' ? 'setting' : target.editable ?? 'emotion';

// Pin both boundaries to the user's selection. Ignore extra fields in the response.
export function applyCutRevision(target: CutTarget, proposal: SuggestedCut, skipped: CutField[] = []): SuggestedCut {
  const scope = editScope(target);
  return {
    name: target.name,
    setting: scope === 'emotion' || skipped.includes('setting') ? target.setting : proposal.setting,
    emotion: scope === 'setting' || skipped.includes('emotion') ? target.emotion : proposal.emotion,
  };
}

// Shared by the local preview and all providers. Never serialize a workspace row.
export function cutInput(request: CutRequest) {
  const { target, instruction, sharedInstruction } = request;
  const scene = target?.id === 'scene-1';
  return {
    ...(sharedInstruction?.trim() ? { sharedInstruction: sharedInstruction.trim() } : {}),
    instruction,
    style: scene ? '' : request.style,
    characters: scene ? [] : request.characters,
    ...(target && { target: {
      id: target.id,
      name: scene ? '' : target.name,
      editable: editScope(target),
      setting: editScope(target) === 'emotion' ? '' : target.setting,
      emotion: editScope(target) === 'setting' ? '' : target.emotion,
    } }),
  };
}

export interface CutSuggestion {
  cuts: SuggestedCut[];
  // Zero means the user did not specify a repeat count.
  repeats: number;
}

export type CutResult = { usage?: Usage } & (
  | {
      ok: true;
      suggestion: CutSuggestion;
      httpStatus: number;
      responseModel?: string;
      servedTier?: string;
    }
  | { ok: false; message: string; attempted?: true; end?: import('./vibeThread').VibeEnd });
