import { tx } from './interfaceLanguage';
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

interface WeightSpan {
  start: number;
  text: string;
  weight: number;
  unmatched?: boolean;
}

export const openRangeNote = '강조 범위가 입력 끝까지 이어집니다.';

export function inspectWeights(text: string, model: ModelId) {
  const spans: WeightSpan[] = [];
  const notes: string[] = [];
  const opens: WeightSpan[] = [];
  let numericOpener: WeightSpan | undefined;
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
  // A weighted brace can contain another brace which is a wildcard choice.
  const braces: { start: number; choice: boolean }[] = [];
  const choices = new Map<number, number>();
  for (const mark of text.matchAll(/[{}|]/g)) {
    if (mark[0] === '{') braces.push({ start: mark.index!, choice: false });
    else if (mark[0] === '}') {
      const open = braces.pop();
      if (open?.choice) choices.set(open.start, mark.index! + 1);
    } else if (braces.length) braces[braces.length - 1].choice = true;
  }
  const tokens = /<[^<>\n]+>|\|\|[\s\S]*?\|\||[\d.+-]+|::|[{}\[\]]/g;
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    let token = match[0];
    const at = match.index;
    const afterChoice = choices.get(at);
    if (afterChoice !== undefined) {
      tokens.lastIndex = afterChoice;
      continue;
    }
    if (token.startsWith('<') || token.startsWith('||')) continue;
    if (/^[\d.+-]/.test(token)) {
      if (!text.startsWith('::', tokens.lastIndex)) continue;
      if (
        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(token) ||
        !Number.isFinite(Number(token))
      ) {
        notes.push(
          tx(
            '{0}번째 문자 · 수치 가중치의 숫자와 소수점을 확인하세요.',
            at + 1,
          ),
        );
        continue;
      }
      token += '::';
      tokens.lastIndex += 2;
    }
    add(at);
    const delimiter: WeightSpan = { start: at, text: token, weight: 1 };
    spans.push(delimiter);
    end = at + token.length;
    if (token.endsWith('::')) {
      opens.length = 0;
      numericOpener = token === '::' ? undefined : delimiter;
      depth = 0;
      numeric = token === '::' ? 1 : Number(token.slice(0, -2));
      if (
        token !== '::' &&
        (model.endsWith('-3') ||
          (numeric < 0 &&
            model.startsWith('nai-diffusion-4-') &&
            !model.startsWith('nai-diffusion-4-5')))
      ) {
        // Keep the unsupported syntax visible without claiming it multiplies the tag.
        numeric = 1;
        notes.push(
          tx(
            '{0}번째 문자 · 선택한 모델이 이 수치 가중치를 지원하지 않습니다.',
            at + 1,
          ),
        );
      }
    } else {
      depth += token === '{' || token === ']' ? 1 : -1;
      if (token === '{' || token === '[') opens.push(delimiter);
      else if (opens.at(-1)?.text === (token === '}' ? '{' : '[')) opens.pop();
      else {
        delimiter.unmatched = true;
        notes.push(
          tx('{0}번째 문자 · 여닫는 괄호의 종류와 위치를 확인하세요.', at + 1),
        );
      }
    }
  }
  add(text.length);
  if (numericOpener) opens.push(numericOpener);
  for (const opener of opens) opener.unmatched = true;
  if (opens.length) notes.push(tx(openRangeNote));
  return { spans, notes };
}
