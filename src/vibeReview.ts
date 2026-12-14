import type { Provider } from './recipeAssistant';

// Keep the review profile independent from custom text-only draft models.
const google = ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.8-flash'];
export const imageModels: Record<Provider, string[]> = {
  gemini: google,
  vertex: google,
  vertexAccount: google,
  openai: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-4.1-mini'],
  anthropic: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-fable-5-2'],
  openrouter: ['openai/gpt-6-luna', 'openai/gpt-4.1-mini', 'google/gemini-4-hydrogen', 'anthropic/claude-sonnet-5.5'],
};

export const reviewLimit = 24;
export const reviewFileBytes = 48 * 1024 * 1024;
export const criteria = ['face', 'outfit', 'expression', 'pose'] as const;
export type Criterion = (typeof criteria)[number];
export type ReviewSource = { number: number; sha256: string } & (
  | { kind: 'result'; id: string }
  | { kind: 'reference'; sceneId: string; id: string }
  | { kind: 'file' }
);
export interface ReviewInput {
  provider: Provider;
  model: string;
  projectId?: string;
  revision?: string;
  criteria: Criterion[];
  instruction: string;
  // First is the baseline. The number always travels with the source ID.
  sources: ReviewSource[];
}
export interface Finding {
  number: number;
  verdict: 'same' | 'different' | 'uncertain';
  reason: string;
}
export interface ReviewPreview {
  ticket: string;
  pages: Uint8Array[];
  bytes: number;
}
type Reply<T> = { ok: true; value: T } | { ok: false; message: string; attempted?: boolean };
export type ReviewFiles = Record<number, Uint8Array>;
export interface ReviewClient {
  prepare(id: string, input: ReviewInput, files: ReviewFiles): Promise<Reply<ReviewPreview>>;
  send(ticket: string, files: ReviewFiles): Promise<Reply<Finding[]>>;
  cancel(id: string): Promise<boolean>;
}
