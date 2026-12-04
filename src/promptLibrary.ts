import type { WorkspaceDraft } from './renderer/preview/workspaceDraft';
import { V5_QUALITY_TAGS, V5_UC_PRESETS } from './workspaceGenerationSettings';

export type PresetKind = 'main' | 'character';
export type PresetContent = {
  kind: PresetKind;
  name: string;
  prompt: string;
  negativePrompt: string;
  qualityTags?: WorkspaceDraft['qualityTags'];
  ucPreset?: WorkspaceDraft['ucPreset'];
};
export type PromptPreset = PresetContent & { id: string; deleted: boolean };
export interface LibrarySnapshot {
  revision: string;
  entries: PromptPreset[];
}
export type LibraryCode =
  | 'LIBRARY_INPUT'
  | 'LIBRARY_LIMIT'
  | 'LIBRARY_CONFLICT'
  | 'LIBRARY_CORRUPT'
  | 'LIBRARY_VERSION'
  | 'LIBRARY_IO'
  | 'LIBRARY_UNTRUSTED';
export class LibraryError extends Error {
  constructor(readonly code: LibraryCode) {
    super(code);
  }
}
export type LibraryReply =
  { ok: true; value: LibrarySnapshot } | { ok: false; code: LibraryCode };
export interface LibraryClient {
  read: () => Promise<LibraryReply>;
  save: (
    revision: string,
    content: PresetContent,
    id?: string,
  ) => Promise<LibraryReply>;
  setDeleted: (
    revision: string,
    id: string | string[],
    deleted: boolean,
  ) => Promise<LibraryReply>;
  remove: (revision: string, id: string | string[], source?: 'active') => Promise<LibraryReply>;
}
export const LIBRARY_LIMITS = Object.freeze({
  bytes: 2 * 1024 * 1024,
  entries: 200,
  text: 65536,
});
export function libraryCheck(
  value: unknown,
  code: LibraryCode = 'LIBRARY_INPUT',
): asserts value {
  if (!value) throw new LibraryError(code);
}
export function libraryId(value: unknown): asserts value is string {
  libraryCheck(
    typeof value === 'string' &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value),
  );
}
export function validatePreset(
  value: unknown,
  stored = false,
): PresetContent | PromptPreset {
  libraryCheck(value && typeof value === 'object' && !Array.isArray(value));
  const p = value as Record<string, unknown>;
  libraryCheck(p.kind === 'main' || p.kind === 'character');
  const keys = [
    'kind',
    'name',
    'prompt',
    'negativePrompt',
    ...(p.kind === 'main' ? ['qualityTags', 'ucPreset'] : []),
    ...(stored ? ['id', 'deleted'] : []),
  ];
  libraryCheck(
    Object.keys(p).length === keys.length &&
      keys.every((key) => Object.hasOwn(p, key)),
  );
  ['name', 'prompt', 'negativePrompt'].forEach((key) =>
    libraryCheck(
      typeof p[key] === 'string' &&
        !(p[key] as string).includes('\0') &&
        (p[key] as string).length <=
          (key === 'name' ? 120 : LIBRARY_LIMITS.text),
    ),
  );
  libraryCheck((p.name as string).trim().length > 0);
  if (p.kind === 'main') {
    libraryCheck(
      typeof p.qualityTags === 'string' &&
        Object.hasOwn(V5_QUALITY_TAGS, p.qualityTags),
    );
    libraryCheck(
      typeof p.ucPreset === 'string' &&
        Object.hasOwn(V5_UC_PRESETS, p.ucPreset),
    );
  }
  if (stored) {
    libraryId(p.id);
    libraryCheck(typeof p.deleted === 'boolean');
  }
  return structuredClone(value) as PresetContent | PromptPreset;
}
export const presetContent = (p: PresetContent): PresetContent => ({
  kind: p.kind,
  name: p.name,
  prompt: p.prompt,
  negativePrompt: p.negativePrompt,
  ...(p.kind === 'main'
    ? { qualityTags: p.qualityTags, ucPreset: p.ucPreset }
    : {}),
});

export function presetFromDraft(
  draft: WorkspaceDraft,
  kind: PresetKind,
  characterId?: string,
): PresetContent {
  if (kind === 'character') {
    const c = draft.characters.find((v) => v.id === characterId);
    return {
      kind,
      name: '',
      prompt: c?.prompt ?? '',
      negativePrompt: c?.negativePrompt ?? '',
    };
  }
  return {
    kind,
    name: '',
    prompt: draft.prompt,
    negativePrompt: draft.negativePrompt,
    qualityTags: draft.qualityTags ?? 'none',
    ucPreset: draft.ucPreset ?? 'none',
  };
}
export interface PresetApplication {
  mode: 'replace' | 'append';
  prompt: boolean;
  negative: boolean;
  presets: boolean;
  characterId?: string;
}
export function applyPromptPreset(
  draft: WorkspaceDraft,
  preset: PresetContent,
  options: PresetApplication,
  id: () => string = () => crypto.randomUUID(),
): WorkspaceDraft {
  validatePreset(preset);
  libraryCheck(options.mode === 'replace' || options.mode === 'append');
  libraryCheck(
    options.prompt ||
      options.negative ||
      (preset.kind === 'main' && options.presets),
  );
  const next = structuredClone(draft);
  const text = (before: string, after: string) =>
    options.mode === 'replace'
      ? after
      : [before, after].filter((v) => v.length > 0).join('\n');
  if (preset.kind === 'main') {
    if (options.prompt) next.prompt = text(next.prompt, preset.prompt);
    if (options.negative)
      next.negativePrompt = text(next.negativePrompt, preset.negativePrompt);
    if (options.presets) {
      libraryCheck(
        next.family === 'v5' ||
          (preset.qualityTags === 'none' && preset.ucPreset === 'none'),
      );
      if (next.qualityTags !== undefined || preset.qualityTags !== 'none')
        next.qualityTags = preset.qualityTags;
      if (next.ucPreset !== undefined || preset.ucPreset !== 'none')
        next.ucPreset = preset.ucPreset;
    }
  } else {
    let c = next.characters.find((v) => v.id === options.characterId);
    if (options.characterId) libraryCheck(c);
    if (!c) {
      libraryCheck(next.characters.length < 32, 'LIBRARY_LIMIT');
      c = {
        id: id(),
        prompt: '',
        negativePrompt: '',
        enabled: true,
        cell: { row: 2, column: 2 },
      };
      next.characters.push(c);
    }
    if (options.prompt) c.prompt = text(c.prompt, preset.prompt);
    if (options.negative)
      c.negativePrompt = text(c.negativePrompt, preset.negativePrompt);
  }
  return next;
}
