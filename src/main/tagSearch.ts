// The CSV uses byte limits, but search positions are UTF-16 indices.
const byteLimit = 64;
const matchLimit = 1600;
const resultLimit = 256;
const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const finals = 'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const parts: Record<string, string> = {
  ㄲ: 'ㄱㄱ',
  ㄳ: 'ㄱㅅ',
  ㄵ: 'ㄴㅈ',
  ㄶ: 'ㄴㅎ',
  ㄸ: 'ㄷㄷ',
  ㄺ: 'ㄹㄱ',
  ㄻ: 'ㄹㅁ',
  ㄼ: 'ㄹㅂ',
  ㄽ: 'ㄹㅅ',
  ㄾ: 'ㄹㅌ',
  ㄿ: 'ㄹㅍ',
  ㅀ: 'ㄹㅎ',
  ㅃ: 'ㅂㅂ',
  ㅄ: 'ㅂㅅ',
  ㅆ: 'ㅅㅅ',
  ㅉ: 'ㅈㅈ',
  ㅘ: 'ㅗㅏ',
  ㅙ: 'ㅗㅐ',
  ㅚ: 'ㅗㅣ',
  ㅝ: 'ㅜㅓ',
  ㅞ: 'ㅜㅔ',
  ㅟ: 'ㅜㅣ',
  ㅢ: 'ㅡㅣ',
  ᅀ: 'ㅿ',
  ᇫ: 'ㅿ',
  ᅌ: 'ㆁ',
  ᇰ: 'ㆁ',
  ᅙ: 'ㆆ',
  ᇹ: 'ㆆ',
  ᆞ: 'ㆍ',
};

function jamo(letter: string) {
  const code = letter.charCodeAt(0);
  const compatible =
    initials[code - 0x1100] ??
    finals[code - 0x11a8] ??
    (code >= 0x1161 && code <= 0x1175
      ? String.fromCharCode(code - 0x1161 + 0x314f)
      : letter);
  return parts[compatible] ?? compatible;
}

function normalize(text: string) {
  if (!/[A-Z\u1100-\u11ffㄱ-ㆎ가-힣]/.test(text)) return text;
  return text.replace(/[A-Z\u1100-\u11ffㄱ-ㆎ가-힣]/g, (letter) => {
    if (letter <= 'Z') return letter.toLowerCase();
    return Array.from(letter.normalize('NFD'), jamo).join('');
  });
}

function abbreviation(word: string) {
  const korean = word.match(/[가-힣]/g);
  if (korean) return korean.map((ch) => jamo(ch.normalize('NFD')[0])).join('');
  let result = '';
  for (const token of word.match(/[a-z][^\t\n\v\f\r ]*/g) ?? [])
    result += token[0] + ' ';
  return result;
}

export interface Tag {
  word: string;
  normalized: string;
  shortened: string;
  category: number;
  freq: number;
  redirect: string;
  priority: number;
}

function parse(csv: string) {
  const entries: Tag[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const fields = line.split(',');
    if (fields.length !== 4) continue;
    const [word, category, freq, redirect] = fields;
    if (
      !word ||
      !category.trim() ||
      !freq.trim() ||
      Buffer.byteLength(word) > byteLimit ||
      Buffer.byteLength(redirect) > byteLimit ||
      !Number.isSafeInteger(Number(category)) ||
      !Number.isSafeInteger(Number(freq))
    )
      continue;
    entries.push({
      word,
      normalized: normalize(word),
      shortened: abbreviation(word),
      category: Number(category),
      freq: Number(freq),
      redirect,
      priority: 0,
    });
  }
  return entries;
}

function matches(text: string, query: string) {
  if (text.length < query.length) return false;
  let position = -1;
  for (let i = 0; i < query.length; i++) {
    position = text.indexOf(query[i], position + 1);
    if (position === -1) return false;
  }
  return true;
}

// Prefixes and suffixes win. Else minimize the number of contiguous runs.
// best[k] covers the first k letters anywhere, end[k] ends at the last character.
// Descending updates prevent using the same character twice.
function ranker(query: string) {
  const missing = 255;
  const best = new Uint8Array(query.length + 1);
  const end = new Uint8Array(query.length + 1);
  return (text: string) => {
    if (text.startsWith(query) || text.endsWith(query)) return 0;
    // Preserve the previous 64-position scoring limit after jamo expansion.
    if (text.length < query.length || text.length > byteLimit) return missing;
    if (text.includes(query)) return 1;
    best.fill(missing);
    end.fill(missing);
    best[0] = 0;
    for (let i = 0; i < text.length; i++) {
      for (let k = Math.min(i + 1, query.length); k > 0; k--) {
        const cost =
          text[i] === query[k - 1]
            ? Math.min(end[k - 1], best[k - 1] + 1)
            : missing;
        end[k] = cost;
        if (cost < best[k]) best[k] = cost;
      }
    }
    return best[query.length];
  };
}

export function createTagSearch(csv: string) {
  const entries = parse(csv);
  return (input: string): Tag[] => {
    // A three-byte Hangul syllable expands to at most six jamo.
    if (input.length > 2 * byteLimit) return [];
    const query = normalize(input);
    if (query.length > 2 * byteLimit) return [];
    const found: Tag[] = [];
    const direct = new Set<string>();
    for (const tag of entries) {
      if (!matches(tag.normalized, query)) continue;
      if (tag.redirect === 'null') direct.add(tag.word);
      found.push(tag);
      if (found.length === matchLimit) break;
    }
    const score = ranker(query);
    return found
      .filter((t) => t.redirect === 'null' || !direct.has(t.redirect))
      .map((tag) => ({
        tag,
        short: score(tag.shortened),
        full: score(tag.normalized),
      }))
      .sort(
        (a, b) =>
          a.short - b.short || a.full - b.full || b.tag.freq - a.tag.freq,
      )
      .slice(0, resultLimit)
      .map((hit) => hit.tag);
  };
}
