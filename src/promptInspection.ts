import type { ModelId } from './workspaceCatalog';

export function tagAt(text: string, caret: number) {
  const left = text.slice(0, caret);
  if (left.lastIndexOf('<') > left.lastIndexOf('>')) return;
  const match = left.match(
    /(?:^|[,\n{}\[\]|:]|>)\s*([a-z0-9][a-z0-9_ ()'-]*)$/i,
  );
  if (!match || !/[a-z]/i.test(match[1]) || match[1].trim().length < 2) return;
  const rest = text
    .slice(caret)
    .match(/^[a-z0-9_ ()'-]*/i)![0]
    .trimEnd();
  return {
    query: match[1].trim(),
    start: caret - match[1].length,
    end: caret + rest.length,
  };
}

export function inspectWeights(text: string, model: ModelId) {
  const spans: { start: number; text: string; weight: number }[] = [];
  const notes: string[] = [];
  const opens: string[] = [];
  let numeric = 1,
    depth = 0,
    end = 0;
  const add = (stop: number) => {
    if (stop > end)
      spans.push({
        start: end,
        text: text.slice(end, stop),
        weight: Number((numeric * 1.05 ** depth).toPrecision(5)),
      });
  };
  // References and workspace choice expressions expand later. Display them as a unit.
  const tokens =
    /<[^<>\n]+>|\{[^{}\n]*\|[^{}\n]*\}|(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+))?::|[{}\[\]]/g;
  for (const m of text.matchAll(tokens)) {
    const token = m[0],
      at = m.index!;
    if (token.length > 1 && !token.endsWith('::')) continue;
    add(at);
    spans.push({ start: at, text: token, weight: 1 });
    end = at + token.length;
    if (token.endsWith('::')) {
      if (
        token !== '::' &&
        (/[\d.+-]/.test(text[at - 1] ?? '') ||
          !Number.isFinite(Number(token.slice(0, -2))))
      ) {
        notes.push(
          at + 1 + '번째 문자 · 수치 가중치의 숫자와 소수점을 확인하세요.',
        );
      }
      opens.length = 0;
      depth = 0;
      numeric = token === '::' ? 1 : Number(token.slice(0, -2));
      if (
        token !== '::' &&
        (model.endsWith('-3') ||
          (numeric < 0 &&
            model.startsWith('nai-diffusion-4-') &&
            !model.startsWith('nai-diffusion-4-5')))
      )
        notes.push(
          at +
            1 +
            '번째 문자 · 선택한 모델이 이 수치 가중치를 지원하지 않습니다.',
        );
    } else {
      depth += token === '{' || token === ']' ? 1 : -1;
      if (token === '{' || token === '[') opens.push(token);
      else if (opens.at(-1) === (token === '}' ? '{' : '[')) opens.pop();
      else
        notes.push(
          at + 1 + '번째 문자 · 여닫는 괄호의 종류와 위치를 확인하세요.',
        );
    }
  }
  add(text.length);
  if (opens.length || numeric !== 1 || depth)
    notes.push('강조 범위가 입력 끝까지 이어집니다.');
  return { spans, notes };
}
