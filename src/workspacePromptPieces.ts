import { tx } from './interfaceLanguage';
/* eslint no-bitwise: off, no-restricted-syntax: off -- Seed mixing uses 32-bit arithmetic; input scans are bounded. */
import type { WorkspaceDraft } from './renderer/preview/workspaceDraft';

// Translate built-in field labels only. A named wildcard is user data.
export function fieldLabel(field: string) {
  if (field === '기본 프롬프트' || field === '부정 프롬프트') return tx(field);
  const match = /^캐릭터 (\d+) (기본|부정)$/.exec(field);
  if (!match) return field;
  return tx(match[2] === '기본' ? '캐릭터 {0} 기본' : '캐릭터 {0} 부정', match[1]);
}

export const unexpanded = (text: string) =>
  text.includes('|') || /<[^>]*\.[^>]*>/.test(text);

export interface PromptPiece {
  key: string;
  text: string;
  multi: boolean;
}
const invalid = (): never => {
  throw Error('UNSUPPORTED_DRAFT');
};
const keyPattern = /^[^<>.|{}\r\n]{1,80}\.[^<>.|{}\r\n]{1,80}$/u;
export function validPieces(value: unknown): value is PromptPiece[] {
  if (!Array.isArray(value) || value.length > 256) return false;
  let total = 0;
  const keys = new Set<string>();
  return value.every((p) => {
    if (
      !p ||
      Object.keys(p).length !== 3 ||
      typeof p.key !== 'string' ||
      !keyPattern.test(p.key) ||
      keys.has(p.key) ||
      typeof p.text !== 'string' ||
      p.text.length > 65536 ||
      /\0/.test(p.key + p.text) ||
      typeof p.multi !== 'boolean'
    )
      return false;
    keys.add(p.key);
    total += p.key.length + p.text.length;
    return total <= 131072;
  });
}

export function multiPieceLines(text: string) {
  const lines = text.split(/\r?\n/);
  const candidates = lines.filter((line) => line.trim().length > 0);
  return { candidates, ignored: lines.length - candidates.length };
}

const importError = (field: string, reason: string): never => {
  throw Error(`${field} — ${reason}`);
};
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function pieceName(value: unknown, field: string) {
  if (value === undefined || value === null)
    return importError(field, tx('이름(name)을 입력하세요.'));
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    !/^[^<>.|{}\r\n\0]{1,80}$/u.test(value)
  )
    return importError(
      field,
      tx('이름은 1~80자이며 . < > | { }와 줄바꿈을 쓸 수 없습니다.'),
    );
  return value;
}
export function inspectPieceImport(value: unknown) {
  if (!isRecord(value))
    return importError('JSON', tx('조각 모음 객체가 필요합니다.'));
  const libraries =
    'pieces' in value
      ? [[value.name ?? value.description, value] as const]
      : Object.entries(isRecord(value.library) ? value.library : {});
  const pieces: PromptPiece[] = [];
  const seen = new Set<string>();
  let ignored = 0;
  for (const [rawGroup, lib] of libraries) {
    const group = pieceName(rawGroup, tx('모음 이름'));
    if (!isRecord(lib)) return importError(group, tx('모음 객체가 필요합니다.'));
    let rows: unknown[];
    if (Array.isArray(lib.pieces)) rows = lib.pieces;
    else if (isRecord(lib.pieces)) {
      const modes = isRecord(lib.multi) ? lib.multi : {};
      rows = Object.entries(lib.pieces).map(([name, prompt]) => ({
        name,
        prompt,
        multi: modes[name],
      }));
    } else return importError(group, tx('pieces 목록이 필요합니다.'));
    for (const [index, row] of rows.entries()) {
      const field = `${group}.pieces[${index}]`;
      if (!isRecord(row)) return importError(field, tx('조각 객체가 필요합니다.'));
      const key = `${group}.${pieceName(row.name, field + '.name')}`;
      if (seen.has(key))
        return importError(
          field + '.name',
          tx('{0} 이름이 파일 안에서 중복됩니다.', key),
        );
      seen.add(key);
      const candidates = Array.isArray(row.prompt);
      let text: string;
      if (Array.isArray(row.prompt)) {
        if (row.multi === false)
          return importError(
            key,
            tx('후보 배열에는 multi: false를 쓸 수 없습니다.'),
          );
        for (const [i, candidate] of row.prompt.entries()) {
          if (typeof candidate !== 'string' || /[\r\n]/u.test(candidate))
            return importError(
              tx('{0} 후보 {1}', key, i + 1),
              tx('후보 하나를 한 줄의 문자열로 적으세요.'),
            );
        }
        text = row.prompt.join('\n');
      } else if (typeof row.prompt === 'string') text = row.prompt;
      else
        return importError(
          key + '.prompt',
          tx('태그 문자열이나 후보 배열이 필요합니다.'),
        );
      const multi = row.multi ?? candidates;
      if (typeof multi !== 'boolean')
        return importError(key + '.multi', tx('true 또는 false를 입력하세요.'));
      if (!text.trim())
        return importError(key + '.prompt', tx('후보가 비어 있습니다.'));
      if (text.includes('\0') || text.length > 65536)
        return importError(
          key + '.prompt',
          tx('내용은 65,536자 이하이며 널 문자를 쓸 수 없습니다.'),
        );
      if (multi) {
        const lines = multiPieceLines(text);
        ignored += lines.ignored;
        text = lines.candidates.join('\n');
      }
      pieces.push({ key, text, multi });
      if (pieces.length > 256)
        return importError(key, tx('한 번에 조각 256개까지 읽을 수 있습니다.'));
    }
  }
  if (!pieces.length) return importError('pieces', tx('가져올 조각이 없습니다.'));
  if (!validPieces(pieces))
    return importError('pieces', tx('이름과 내용을 합쳐 131,072자를 넘었습니다.'));
  return { pieces, ignored };
}

export interface WildcardChoice {
  key: string;
  label: string;
  candidates: string[];
}

export interface CandidateIndex {
  key: string;
  index: number;
}

interface ChoiceControl {
  candidate?: CandidateIndex;
  // Optional provenance for a local preview. Never match expanded tags by text.
  resolved?: (field: string, path: string[], value: string) => void;
  missing?: (field: string, key: string) => void;
  visit?: (choice: WildcardChoice, field: string) => void;
}

// Use only the approved image seed. Rebinding an interrupted reservation repeats the same choices.
export function expandDraft(
  input: WorkspaceDraft,
  seed: number,
  control?: ChoiceControl,
): WorkspaceDraft {
  const dictionary = new Map(input.pieces?.map((p) => [p.key, p]));
  const lineChoices = new Map<string, string[]>();
  let state = seed >>> 0;
  let usedCandidate = false;
  let budget = 524288;
  const pick = (count: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * count);
  };
  const expand = (
    text: string,
    path: string[],
    depth: number,
    field: string,
  ): string => {
    if (!/[<{|]/.test(text)) return text;
    budget -= text.length;
    if (depth > 16 || budget < 0) return invalid();
    let output = '';
    const choice = (
      options: string[],
      nextPath: string[],
      key?: string,
      label = field,
    ) => {
      if (!options.length) return invalid();
      const randomIndex = pick(options.length);
      if (key && control?.visit)
        control.visit({ key, label, candidates: options }, field);
      const selected = control?.candidate;
      if (!selected || selected.key !== key)
        return expand(options[randomIndex], nextPath, depth + 1, field);
      const value = options[selected.index];
      if (value === undefined) return invalid();
      usedCandidate = true;
      // Nested choices in this candidate must not shift subsequent choices in the comparison.
      const followingState = state;
      const expanded = expand(value, nextPath, depth + 1, field);
      state = followingState;
      return expanded;
    };
    const tokens = /<([^<>\n]{1,161})>|\|\||\{/g;
    let start = 0;
    for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
      output += text.slice(start, match.index);
      const inlineKey =
        control && depth === 0 ? `@${field}:${match.index}` : undefined;
      if (match[1] !== undefined) {
        const key = match[1];
        if (!key.includes('.')) output += match[0];
        else {
          const piece = dictionary.get(key);
          if (!piece) {
            control?.missing?.(field, key);
            return invalid();
          }
          if (path.includes(key)) return invalid();
          const from = output.length;
          if (piece.multi) {
            let options = lineChoices.get(key);
            if (!options) {
              options = multiPieceLines(piece.text).candidates;
              if (!options.length) return invalid();
              lineChoices.set(key, options);
            }
            output += choice(options, [...path, key], key, key);
          } else output += expand(piece.text, [...path, key], depth + 1, field);
          control?.resolved?.(field, [...path, key], output.slice(from));
        }
      } else if (match[0] === '||') {
        const end = text.indexOf('||', tokens.lastIndex);
        if (end < 0) return invalid();
        const options = text.slice(tokens.lastIndex, end).split('|');
        output += choice(options, path, inlineKey);
        tokens.lastIndex = end + 2;
      } else {
        let nesting = 1;
        let i = tokens.lastIndex;
        let mark = i;
        const options: string[] = [];
        while (i < text.length && nesting) {
          budget -= 1;
          if (budget < 0) return invalid();
          if (text[i] === '{') nesting += 1;
          else if (text[i] === '}') nesting -= 1;
          else if (text[i] === '|' && nesting === 1) {
            options.push(text.slice(mark, i));
            mark = i + 1;
          }
          i += 1;
        }
        if (nesting) {
          output += '{';
        } else {
          options.push(text.slice(mark, i - 1));
          output +=
            options.length === 1
              ? `{${expand(options[0], path, depth + 1, field)}}`
              : choice(options, path, inlineKey);
          tokens.lastIndex = i;
        }
      }
      if (output.length > 65536) return invalid();
      start = tokens.lastIndex;
    }
    output += text.slice(start);
    if (output.length > 65536) return invalid();
    return output;
  };
  // Field names form the stable @field:offset sweep key, including for pending queues.
  const draft = {
    ...input,
    prompt: expand(input.prompt, [], 0, '기본 프롬프트'),
    negativePrompt: expand(input.negativePrompt, [], 0, '부정 프롬프트'),
    characters: input.characters.map((c, i) =>
      c.enabled &&
      typeof c.prompt === 'string' &&
      c.prompt.trim() &&
      typeof c.negativePrompt === 'string'
        ? {
            ...c,
            prompt: expand(c.prompt, [], 0, `캐릭터 ${i + 1} 기본`),
            negativePrompt: expand(
              c.negativePrompt,
              [],
              0,
              `캐릭터 ${i + 1} 부정`,
            ),
          }
        : c,
    ),
  };
  if (control?.candidate && !usedCandidate) return invalid();
  delete draft.pieces;
  return draft;
}

export function expandGenerationDraft(
  input: WorkspaceDraft,
  seed: number,
  control?: ChoiceControl,
) {
  const effective =
    input.model === 'nai-diffusion-5-full-medium'
      ? {
          ...input,
          steps: '14',
          ucPreset: 'heavy' as const,
          negativePrompt: '',
          characters: input.characters.map((c) => ({
            ...c,
            negativePrompt: '',
          })),
        }
      : input;
  return expandDraft(effective, seed, control);
}

export function shotChoices(draft: WorkspaceDraft, seed: number) {
  const choices = new Map<string, WildcardChoice & { fields: string[] }>();
  expandGenerationDraft(draft, seed, {
    visit: (entry, field) => {
      const existing = choices.get(entry.key);
      if (!existing) choices.set(entry.key, { ...entry, fields: [field] });
      else if (!existing.fields.includes(field)) existing.fields.push(field);
    },
  });
  return [...choices.values()];
}
