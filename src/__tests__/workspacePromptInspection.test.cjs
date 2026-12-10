const assert = require('node:assert/strict');
const { test } = require('node:test');
const { tagAt, inspectWeights } = require('../promptInspection');
const { resultFilenames } = require('../resultNaming');
const { convertedFilename } = require('../imageConversion');

test('completing a partial tag replaces only the active tag inside a weighted range', () => {
  const input = 'portrait, 1.5::blue hair ::, smile';
  const range = tagAt(input, input.indexOf('blue') + 3);
  assert.equal(range.query, 'blu');
  assert.equal(
    input.slice(0, range.start) + 'blue eyes' + input.slice(range.end),
    'portrait, 1.5::blue eyes ::, smile',
  );
  assert.equal(tagAt('portrait, <group.tags', 21), undefined);
});

test('weight preview preserves input, resolves scope and reports model limits', () => {
  const input = 'portrait, 1.5::smile, blue eyes ::, hat';
  const { spans, notes } = inspectWeights(input, 'nai-diffusion-5-full');
  assert.equal(spans.map((s) => s.text).join(''), input);
  assert.equal(spans.find((s) => s.text.includes('blue eyes')).weight, 1.5);
  assert.equal(spans.at(-1).weight, 1);
  assert.equal(notes.length, 0);
  assert.deepEqual(
    inspectWeights('{a|{b|2::c}}, ||[a|b]||', 'nai-diffusion-3').notes,
    [],
  );
  assert.match(
    inspectWeights('1..5::hat', 'nai-diffusion-5-full').notes.join(),
    /소수점/,
  );
  assert.equal(inspectWeights('{{hat ::', 'nai-diffusion-3').notes.length, 0);
  assert.equal(
    inspectWeights('{{hat ::', 'nai-diffusion-3').spans[2].weight,
    1.1025,
  );
  assert.match(
    inspectWeights('-1::hat ::', 'nai-diffusion-4-full').notes.join(),
    /모델/,
  );
  assert.deepEqual(
    inspectWeights('-1::hat ::', 'nai-diffusion-4-5-full').notes,
    [],
  );
  assert.match(inspectWeights('{hat', 'nai-diffusion-3').notes.join(), /끝/);
  assert.deepEqual(
    inspectWeights('{blue|red}, <group.piece>', 'nai-diffusion-3').notes,
    [],
  );
  assert.match(inspectWeights('{hat]', 'nai-diffusion-3').notes.join(), /괄호/);
});

test('unsupported numeric weights warn without displaying a multiplier', () => {
  for (const [model, value, expected] of [
    ['nai-diffusion-3', 1.5, 1],
    ['nai-diffusion-4-full', -1, 1],
    ['nai-diffusion-4-5-full', -1, -1],
  ]) {
    const { spans, notes } = inspectWeights(value + '::hat::', model);
    assert.equal(spans[1].weight, expected);
    assert.equal(notes.length, expected === 1 ? 1 : 0);
  }
});

test('inline emphasis identifies the remaining open delimiters without changing the text', () => {
  const model = 'nai-diffusion-5-full';
  const text = '1.3::red coat, gold trim::, smile';
  const spans = inspectWeights(text, model).spans;
  assert.deepEqual(spans.filter(s => s.weight !== 1).map(s => s.text), ['red coat, gold trim']);
  assert.equal(spans.map(s => s.text).join(''), text);
  const open = text => inspectWeights(text, model).spans.filter(s => s.unmatched).map(s => s.text);
  assert.deepEqual(open('1.3::{{a} [b'), ['1.3::', '{', '[']);
  assert.deepEqual(open('1.3::{{a ::, smile'), []);
  assert.deepEqual(open('1::tag'), ['1::']);
  assert.deepEqual(open('{a}}'), ['}']);
  assert.deepEqual(open('[a}'), ['[', '}']);
  assert.doesNotMatch(inspectWeights('{a}}', model).notes.join(), /입력 끝/);
  assert.deepEqual(open('{red|blue}, <outfit.a>, ||{a||'), []);
});

test('recipe filenames retain the original situation number and handle collisions and legacy cuts', () => {
  const scene = { id: 's', name: '내 씬' };
  const first = {
    id: 'a',
    sceneId: 's',
    naming: { recipe: '항구/작업', situation: '분노', number: 3, shot: 2 },
  };
  const next = { ...first, id: 'b' };
  const legacy = { id: 'c', sceneId: 's' };
  const names = resultFilenames([first, next, legacy], [scene], 'recipe');
  assert.equal(names.get('a'), '항구_작업_03_분노_02.png');
  assert.equal(new Set(names.values()).size, 3);
  assert.equal(names.get('c'), '내 씬_c.png');
  assert.equal(
    resultFilenames([first], [scene], 'recipe').get('a'),
    names.get('a'),
  );
});

test('adding an edit beside an earlier source leaves existing scene filenames intact', () => {
  const scenes = [{ id: 's', name: '정원' }];
  const originals = ['a', 'b'].map(id => ({ id, sceneId: 's' }));
  const edit = { id: 'e', origin: 'edited', editNumber: 1, sceneId: 's', sourceId: 'b' };
  const later = { ...edit, id: 'f', sourceId: 'a', editNumber: 2 };
  const before = resultFilenames([...originals, edit], scenes, 'scene');
  const after = resultFilenames([originals[0], later, originals[1], edit], scenes, 'scene');
  assert.deepEqual([...before.values()], ['정원_01.png', '정원_02.png', '정원_편집_01.png']);
  for (const [id, name] of before) assert.equal(after.get(id), name);
  assert.equal(after.get('f'), '정원_편집_02.png');
});

test('emoji survive stem truncation and collision names fit a filesystem component', () => {
  const scene = { id: 's', name: 'x'.repeat(77) + '🎨' };
  const img = { id: 'cut', sceneId: 's' };
  const named = resultFilenames([img], [scene], 'scene').get('cut');
  assert.equal(named, 'x'.repeat(77) + '_01.png');
  assert.equal(convertedFilename('x'.repeat(119) + '🎨.png', 'webp'), 'x'.repeat(119) + '.webp');
  const filename = convertedFilename('🌸'.repeat(120) + '.png', 'webp', 640);
  assert.ok(Buffer.byteLength(filename) <= 255);
  assert.equal(Buffer.from(filename).toString(), filename);
});
