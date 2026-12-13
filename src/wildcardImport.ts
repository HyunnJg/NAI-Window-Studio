import { tx } from './interfaceLanguage';
import { inspectPieceImport, validPieces } from './workspacePromptPieces';
import type { PromptPiece } from './workspacePromptPieces';
import type { WorkspaceDraft } from './renderer/preview/workspaceDraft';

export const wildcardInputLimit = 1024 * 1024;
export const wildcardExample = {
  name: '인물',
  pieces: [{ name: '표정', prompt: ['soft smile', 'surprised, wide eyes'] }],
};
export const wildcardRequest = [
  '주제: [원하는 인물·복장·상황을 적으세요]',
  '위 주제로 SDStudio 와일드카드 JSON을 만들어 주세요. 아래 예시와 같은 형식으로 JSON만 답하세요.',
  '각 후보는 한 줄의 영문 이미지 태그로 적고, 한 후보에 속하는 태그는 쉼표로 연결하세요.',
  '모음과 조각 이름에 . < > | { }를 쓰지 말고, 후보에 조각 참조나 선택 문법을 넣지 마세요. 최대 256개 조각입니다.',
  JSON.stringify(wildcardExample, null, 2),
].join('\n');

// Report a trailing comma only if removing those commas yields valid JSON.
function trailingCommaPosition(json: string) {
  let first: number | undefined;
  const withoutCommas = json.replace(
    /"(?:\\[\s\S]|[^"\\])*"?|,(?=[ \t\r\n]*[}\]])/g,
    (token, offset: number) => {
      if (token !== ',') return token;
      first ??= offset;
      return ' ';
    },
  );
  if (first === undefined) return undefined;
  try {
    JSON.parse(withoutCommas);
  } catch {
    return undefined;
  }
  return first;
}

export function readWildcardText(input: string) {
  if (
    input.length > wildcardInputLimit ||
    new TextEncoder().encode(input).length > wildcardInputLimit
  )
    throw Error(tx('JSON은 1 MiB까지 가져올 수 있습니다.'));
  const trimmed = input.trim();
  const blocks = [
    ...trimmed.matchAll(
      /^```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)^```[^\S\r\n]*$/gim,
    ),
  ];
  const json = blocks.length === 1 ? blocks[0][1] : trimmed;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    const comma = trailingCommaPosition(json);
    const nativePosition = /position (\d+)/i.exec(String(error));
    const position =
      comma ?? (nativePosition ? Number(nativePosition[1]) : undefined);
    let location = '';
    if (position !== undefined) {
      const block = blocks.length === 1 ? blocks[0] : undefined;
      const start =
        input.length -
        input.trimStart().length +
        (block ? block.index! + block[0].indexOf('\n') + 1 : 0);
      const lines = input.slice(0, start + position).split(/\r\n|\n|\r/);
      location = tx(' ({0}행 {1}열)', lines.length, lines[lines.length - 1].length + 1);
    }
    const hint =
      comma === undefined
        ? tx('큰따옴표, 끝 쉼표, 괄호를 확인하세요.')
        : tx('닫는 괄호 앞의 끝 쉼표를 지우세요.');
    throw Error(tx('JSON 문법 오류{0}. {1}', location, hint));
  }
  return inspectPieceImport(value);
}

export function planWildcardImport(
  current: PromptPiece[],
  chosen: PromptPiece[],
) {
  const dictionary = new Map(current.map((p) => [p.key, p]));
  for (const p of chosen) dictionary.set(p.key, p);
  const pieces = [...dictionary.values()];
  if (!validPieces(pieces))
    throw Error(
      tx('선택 후 {0}개입니다. 씬 한도는 256개, 이름과 내용 합계 131,072자입니다. 가져올 항목을 줄이세요.', dictionary.size),
    );

  let warning = '';
  const visited = new Set<string>();
  function check(piece: PromptPiece, path: Set<string>) {
    if (visited.has(piece.key)) return;
    path.add(piece.key);
    const lines = piece.multi ? piece.text.split('\n') : [piece.text];
    for (const [i, line] of lines.entries()) {
      const label = piece.multi ? tx('{0} 후보 {1}', piece.key, i + 1) : piece.key;
      if (!warning && /[{}]/u.test(line)) {
        let balance = 0;
        for (const char of line) {
          if (char === '{') balance++;
          if (char === '}') balance--;
          if (balance < 0) break;
        }
        if (balance !== 0)
          warning = tx('{0} — 중괄호의 짝을 확인하세요. 입력한 문구대로 저장됩니다.', label);
      }
      if ((line.match(/\|\|/g)?.length ?? 0) % 2)
        throw Error(tx('{0} — || 선택 구분자의 짝을 확인하세요.', label));
      for (const match of line.matchAll(/<([^<>\n]{1,161})>/g)) {
        const key = match[1];
        if (!key.includes('.')) continue;
        const next = dictionary.get(key);
        if (!next && /^lora:/i.test(key))
          throw Error(
            tx('{0} — {1}은 LoRA 표기입니다. 의도한 외형을 영문 태그로 적거나 등록된 <모음.조각>을 쓰세요.', label, match[0]),
          );
        if (!next) throw Error(tx('{0} — {1} 조각이 없습니다.', label, match[0]));
        if (path.has(key))
          throw Error(tx('{0} — {1} 참조가 순환합니다.', label, match[0]));
        check(next, path);
      }
    }
    path.delete(piece.key);
    visited.add(piece.key);
  }
  for (const p of chosen) check(p, new Set());
  return { pieces, warning };
}

export function scenePieceUses(key: string, draft: WorkspaceDraft) {
  const token = `<${key}>`;
  const uses: string[] = [];
  function add(label: string, text: string) {
    if (text.includes(token)) uses.push(label);
  }
  add(tx('기본 프롬프트'), draft.prompt);
  add(tx('부정 프롬프트'), draft.negativePrompt);
  draft.characters.forEach((c, index) => {
    add(tx('캐릭터 {0} 기본', index + 1), c.prompt);
    add(tx('캐릭터 {0} 부정', index + 1), c.negativePrompt);
  });
  for (const p of draft.pieces ?? []) if (p.key !== key) add(p.key, p.text);
  return uses;
}
