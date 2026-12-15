import type { Provider } from './recipeAssistant';

// Keep the review profile independent from custom text-only draft models.
const google = ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.8-flash'];
export const imageModels: Record<Exclude<Provider, 'compatible'>, string[]> = {
  gemini: google,
  vertex: google,
  vertexAccount: google,
  openai: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-4.1-mini'],
  anthropic: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-fable-5-2'],
  openrouter: ['openai/gpt-6-luna', 'openai/gpt-4.1-mini', 'google/gemini-4-hydrogen', 'anthropic/claude-sonnet-5.5'],
};

export const reviewLimit = 24;
export const targetsPerSheet = 6;

// Share the exact tile rectangles with the results view. No need to decode 24 full PNGs again.
export function reviewLayout(total: number, page: number) {
  const count = Math.min(targetsPerSheet, total - page * targetsPerSheet);
  const width = total <= 2 ? (total === 1 ? 704 : 512) : 344;
  const left = total <= 2 ? width : 512;
  const height = 840;
  const columns = Math.min(count, 3);
  const row = count > 3 ? height / 2 : height;
  const target = (index: number) => ({
    x: left + (index % columns) * width + 6,
    y: Math.floor(index / columns) * row + 52,
    width: width - 12, height: row - 58,
  });
  return { left, height, sheetWidth: left + width * columns, target };
}
export const reviewFileBytes = 48 * 1024 * 1024;
export const criteria = ['face', 'outfit', 'expression', 'pose'] as const;
export type Criterion = (typeof criteria)[number];
export type ReviewSource = { number: number; sha256: string } & (
  | { kind: 'result'; id: string }
  | { kind: 'reference'; sceneId: string; id: string }
  | { kind: 'file' }
);
export interface ReviewInput {
  customModel?: boolean;
  reviewOptions?: Pick<import('./vibeProfiles').Profile, 'tier' | 'extraBody' | 'rates'>;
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
type Reply<T> = { usage?: import('./vibeProfiles').Usage } &
  ({ ok: true; value: T } | { ok: false; message: string; attempted?: boolean; end?: import('./vibeThread').VibeEnd });
export type ReviewFiles = Record<number, Uint8Array>;
export interface ReviewClient {
  prepare(id: string, input: ReviewInput, files: ReviewFiles): Promise<Reply<ReviewPreview>>;
  send(ticket: string, files: ReviewFiles): Promise<Reply<Finding[]>>;
  cancel(id: string): Promise<boolean>;
}
