/* eslint no-bitwise: off, no-restricted-syntax: off -- Seed mixing uses 32-bit arithmetic; input scans are bounded. */
import type { WorkspaceDraft } from './renderer/preview/workspaceDraft';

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
    return importError(field, '이름(name)을 입력하세요.');
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    !/^[^<>.|{}\r\n\0]{1,80}$/u.test(value)
  )
    return importError(
      field,
      '이름은 1~80자이며 . < > | { }와 줄바꿈을 쓸 수 없습니다.',
    );
  return value;
}
export function inspectPieceImport(value: unknown) {
  if (!isRecord(value))
    return importError('JSON', '조각 모음 객체가 필요합니다.');
  const libraries =
    'pieces' in value
      ? [[value.name ?? value.description, value] as const]
      : Object.entries(isRecord(value.library) ? value.library : {});
  const pieces: PromptPiece[] = [];
  const seen = new Set<string>();
  let ignored = 0;
  for (const [rawGroup, lib] of libraries) {
    const group = pieceName(rawGroup, '모음 이름');
    if (!isRecord(lib)) return importError(group, '모음 객체가 필요합니다.');
    let rows: unknown[];
    if (Array.isArray(lib.pieces)) rows = lib.pieces;
    else if (isRecord(lib.pieces)) {
      const modes = isRecord(lib.multi) ? lib.multi : {};
      rows = Object.entries(lib.pieces).map(([name, prompt]) => ({
        name,
        prompt,
        multi: modes[name],
      }));
    } else return importError(group, 'pieces 목록이 필요합니다.');
    for (const [index, row] of rows.entries()) {
      const field = `${group}.pieces[${index}]`;
      if (!isRecord(row)) return importError(field, '조각 객체가 필요합니다.');
      const key = `${group}.${pieceName(row.name, field + '.name')}`;
      if (seen.has(key))
        return importError(
          field + '.name',
          `${key} 이름이 파일 안에서 중복됩니다.`,
        );
      seen.add(key);
      const candidates = Array.isArray(row.prompt);
      let text: string;
      if (Array.isArray(row.prompt)) {
        if (row.multi === false)
          return importError(
            key,
            '후보 배열에는 multi: false를 쓸 수 없습니다.',
          );
        for (const [i, candidate] of row.prompt.entries()) {
          if (typeof candidate !== 'string' || /[\r\n]/u.test(candidate))
            return importError(
              `${key} 후보 ${i + 1}`,
              '후보 하나를 한 줄의 문자열로 적으세요.',
            );
        }
        text = row.prompt.join('\n');
      } else if (typeof row.prompt === 'string') text = row.prompt;
      else
        return importError(
          key + '.prompt',
          '태그 문자열이나 후보 배열이 필요합니다.',
        );
      const multi = row.multi ?? candidates;
      if (typeof multi !== 'boolean')
        return importError(key + '.multi', 'true 또는 false를 입력하세요.');
      if (!text.trim())
        return importError(key + '.prompt', '후보가 비어 있습니다.');
      if (text.includes('\0') || text.length > 65536)
        return importError(
          key + '.prompt',
          '내용은 65,536자 이하이며 널 문자를 쓸 수 없습니다.',
        );
      if (multi) {
        const lines = multiPieceLines(text);
        ignored += lines.ignored;
        text = lines.candidates.join('\n');
      }
      pieces.push({ key, text, multi });
      if (pieces.length > 256)
        return importError(key, '한 번에 조각 256개까지 읽을 수 있습니다.');
    }
  }
  if (!pieces.length) return importError('pieces', '가져올 조각이 없습니다.');
  if (!validPieces(pieces))
    return importError('pieces', '이름과 내용을 합쳐 131,072자를 넘었습니다.');
  return { pieces, ignored };
}
export function importPieces(value: unknown): PromptPiece[] {
  try {
    return inspectPieceImport(value).pieces;
  } catch {
    return invalid();
  }
}

// Use only the approved image seed. Rebinding an interrupted reservation repeats the same choices.
export function expandDraft(
  input: WorkspaceDraft,
  seed: number,
): WorkspaceDraft {
  const dictionary = new Map(input.pieces?.map((p) => [p.key, p]));
  const lineChoices = new Map<string, string[]>();
  let state = seed >>> 0;
  let budget = 524288;
  const pick = (count: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * count);
  };
  const expand = (text: string, path: string[] = [], depth = 0): string => {
    if (!/[<{|]/.test(text)) return text;
    budget -= text.length;
    if (depth > 16 || budget < 0) return invalid();
    let output = '';
    const tokens = /<([^<>\n]{1,161})>|\|\||\{/g;
    let start = 0;
    for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
      output += text.slice(start, match.index);
      if (match[1] !== undefined) {
        const key = match[1];
        if (!key.includes('.')) output += match[0];
        else {
          const piece = dictionary.get(key);
          if (!piece || path.includes(key)) return invalid();
          let chosen = piece.text;
          if (piece.multi) {
            let options = lineChoices.get(key);
            if (!options) {
              options = multiPieceLines(piece.text).candidates;
              if (!options.length) return invalid();
              lineChoices.set(key, options);
            }
            chosen = options[pick(options.length)];
          }
          output += expand(chosen, [...path, key], depth + 1);
        }
      } else if (match[0] === '||') {
        const end = text.indexOf('||', tokens.lastIndex);
        if (end < 0) return invalid();
        const options = text.slice(tokens.lastIndex, end).split('|');
        output += expand(options[pick(options.length)], path, depth + 1);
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
              ? `{${expand(options[0], path, depth + 1)}}`
              : expand(options[pick(options.length)], path, depth + 1);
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
  const draft = {
    ...input,
    prompt: expand(input.prompt),
    negativePrompt: expand(input.negativePrompt),
    characters: input.characters.map((c) =>
      c.enabled &&
      typeof c.prompt === 'string' &&
      c.prompt.trim() &&
      typeof c.negativePrompt === 'string'
        ? {
            ...c,
            prompt: expand(c.prompt),
            negativePrompt: expand(c.negativePrompt),
          }
        : c,
    ),
  };
  delete draft.pieces;
  return draft;
}
