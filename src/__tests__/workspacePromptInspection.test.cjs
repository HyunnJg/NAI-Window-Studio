const assert = require('node:assert/strict');
const { test } = require('node:test');
const { tagAt, inspectWeights } = require('../promptInspection');
const { resultFilenames } = require('../resultNaming');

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
