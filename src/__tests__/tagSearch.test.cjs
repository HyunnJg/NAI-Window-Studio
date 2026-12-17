const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createTagSearch } = require('../main/tagSearch');

const fixture = [
  'short hair,0,100,null',
  'short hairstyle,1,104,short hair',
  'short high,0,2,null',
  'shadow,0,30,null',
  'sh,0,7,null',
  'flash,0,4,null',
  'shade,0,11,null',
  'show,0,8,null',
  'ship,0,5,null',
  'ash,0,3,null',
  '한글,0,50,null',
  '한강,0,30,null',
  '하늘,0,6,null',
  '꽃,0,25,null',
  '광,0,8,null',
  '값,0,5,null',
];
const search = createTagSearch(fixture.join('\n'));
const words = (q) => search(q).map((hit) => hit.word);

test('English abbreviations, gap ranking and aliases match the previous engine', () => {
  assert.deepEqual(words('SH'), [
    'short hair',
    'short high',
    'shadow',
    'shade',
    'show',
    'sh',
    'ship',
    'flash',
    'ash',
  ]);
  assert.deepEqual(words('s h'), ['short hair', 'short high']);
  assert.deepEqual(words('short_hair'), []);
  assert.deepEqual(words('a'), [
    'ash',
    'short hair',
    'shadow',
    'shade',
    'flash',
  ]);
  assert.deepEqual(words('shrt'), ['short hair', 'short high']);
  assert.deepEqual(words('hairstyle'), ['short hairstyle']);
  assert.equal(search('hairstyle')[0].redirect, 'short hair');
  assert.deepEqual(words('').slice(0, 4), [
    'short hair',
    '한글',
    'shadow',
    '한강',
  ]);
});

test('Hangul syllables, conjoining and compatibility jamo and initials agree', () => {
  assert.deepEqual(words('한'), ['한글', '한강', '하늘']);
  assert.deepEqual(words('한'), words('한'));
  assert.deepEqual(words('ㅎㄱ'), ['한글', '한강']);
  assert.deepEqual(words('ㄱㄱ'), ['꽃']);
  assert.deepEqual(words('ㄱㅗㅏ'), ['광']);
  assert.deepEqual(words('ㅂㅅ'), ['값']);
});

test('match groups outrank frequency, including when a later start saves a gap', () => {
  const find = createTagSearch(
    'xaboycz,0,10,null\nxaxabcz,0,3,null\nxaxbxc,0,20,null\nxabc,0,1,null',
  );
  assert.deepEqual(
    find('abc').map((hit) => hit.word),
    ['xabc', 'xaxabcz', 'xaboycz', 'xaxbxc'],
  );
});

test('64 UTF-8 bytes per label and redirect, with bounded input and stable CSV ties', () => {
  const a = 'a'.repeat(64);
  const k = '가'.repeat(21);
  const find = createTagSearch(
    [
      a + ',0,2,null',
      a + 'a,0,4,null',
      'alias,0,10,' + a + 'x',
      k + ',0,1,null',
      k + '나,0,4,null',
      'bob,0,1,null',
      'ben,0,1,null',
    ].join('\r\n'),
  );
  assert.deepEqual(
    find(a).map((t) => t.word),
    [a],
  );
  assert.deepEqual(find(a + 'a'), []);
  assert.deepEqual(find('alias'), []);
  assert.deepEqual(
    find(k).map((t) => t.word),
    [k],
  );
  assert.deepEqual(
    find('b').map((t) => t.word),
    ['bob', 'ben'],
  );
  assert.deepEqual(find('a'.repeat(10000)), []);
});

test('invalid CSV rows cannot silently become zero-frequency tags or partial aliases', () => {
  const find = createTagSearch([
    'valid,0,0,null',
    'missing,,10,null',
    'space,0,  ,null',
    'alias,1,3,valid,extra',
  ].join('\n'));
  assert.deepEqual(find('alias'), []);
  assert.deepEqual(find('').map(t => t.word), ['valid']);
});

test('stop at 1600 matches before alias filtering, then keep 256 ranked hits', () => {
  const data = Array.from(
    { length: 1620 },
    (_, i) => 'test' + i + ',0,' + (i + 1) + ',null',
  );
  const hits = createTagSearch(data.join('\n'))('test');
  assert.equal(hits.length, 256);
  assert.equal(hits[0].word, 'test1599');
  assert.equal(hits.at(-1).word, 'test1344');
  data[0] = 'testalias,0,9999,test1600';
  assert.equal(createTagSearch(data.join('\n'))('test')[0].word, 'testalias');
});

const { startTagSearch } = require('../main/tagSearchClient');
const data = path.resolve(__dirname, '../../release/app/data/db.csv');

test(
  'a worker accepts queries before the corpus is ready and delivers them in order',
  { timeout: 15000 },
  async (t) => {
    const warnings = [];
    const client = startTagSearch(data, true, reason => warnings.push(reason));
    t.after(client.stop);
    const [alias, full, underscore] = await Promise.all(
      ['sole female', 'short hair', 'short_hair'].map(client.search),
    );
    assert.equal(alias[0].redirect, '1girl');
    assert.equal(full[0].word, 'short hair');
    assert.deepEqual(underscore, []);
    assert.deepEqual(Object.keys(full[0]).sort(), ['redirect', 'word']);
    const outstanding = client.search('smile');
    client.stop();
    assert.deepEqual(await outstanding, []);
    assert.deepEqual(await client.search('smile'), []);
    assert.deepEqual(warnings, []);
  },
);

test(
  'missing data leaves direct input usable and settles in-flight work',
  { timeout: 15000 },
  async (t) => {
    const warnings = [];
    const client = startTagSearch(data + '.missing', true, reason => warnings.push(reason));
    t.after(client.stop);
    assert.deepEqual(await client.search('smile'), []);
    assert.deepEqual(await client.search('another'), []);
    assert.deepEqual(warnings, ['missing-file']);
  },
);

test('real corpus suggestions preserve redirects, visible ranking and the 8-item limit', () => {
  const lookup = createTagSearch(fs.readFileSync(data, 'utf8'));
  function suggestions(q) {
    return [
      ...new Set(
        lookup(q).map((t) => (t.redirect === 'null' ? t.word : t.redirect)),
      ),
    ].slice(0, 8);
  }
  assert.deepEqual(suggestions('sole female'), [
    '1girl',
    'sole survivor (female)',
  ]);
  assert.deepEqual(suggestions('smile'), [
    'smile',
    'light smile',
    'naughty face',
    'evil smile',
    'smile precure!',
    'seductive smile',
    'nervous smile',
    'smiley face',
  ]);
  assert.deepEqual(suggestions('school uniform'), [
    'school uniform',
    'tracen school uniform',
    'kita high school uniform',
    'mitakihara school uniform',
    'sakuragaoka high school uniform',
    'ooarai school uniform',
    'tokiwadai school uniform',
    'otonokizaka school uniform',
  ]);
});
