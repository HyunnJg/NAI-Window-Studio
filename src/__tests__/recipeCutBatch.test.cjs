const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const React = require('react');
const { act, create } = require('react-test-renderer');
const {
  createEmptyWorkspace,
} = require('../renderer/generation/connectedDraft');
const { emotionCuts } = require('../workspaceEmotionCuts');
const { sceneReferences } = require('../workspaceReference');
const { matchRecipeScenes } = require('../renderer/generation/sceneRecipe');
require.extensions['.css'] = () => {};

function fixture(t, { other = [], canPrepare = true, actorCount = 1 } = {}) {
  t.mock.method(require('react-dom'), 'createPortal', (editor) => editor);
  const Panel = require('../renderer/componenets/SceneRecipePanel').default;
  const scene = structuredClone(createEmptyWorkspace().scenes[0]);
  const { draft } = scene;
  draft.prompt = 'garden';
  draft.negativePrompt = 'fog';
  draft.characters = Array.from({ length: actorCount }, (_, i) => ({
    id: 'actor-' + i,
    enabled: true,
    prompt: 'traveler, blue coat',
    negativePrompt: 'hat',
    cell: { row: 2, column: 2 },
  }));
  draft.reference = { id: 'face', role: 'character', strength: 1 };
  draft.additionalReferences = [
    { id: 'coat', role: 'character', strength: 0.7 },
  ];
  draft.pieces = [
    { key: '카드.연출', multi: true, text: 'waving\n\n bowing\nreading' },
  ];
  const original = structuredClone(scene);
  const reviews = [];
  const repeats = [];
  let renderer;
  act(() => {
    renderer = create(
      React.createElement(Panel, {
        manage: {},
        presets: [],
        base: scene,
        sources: [scene, ...other],
        canPrepare,
        repeats: '2',
        onRepeats: (value) => repeats.push(value),
        onCreate: (scenes, count) => reviews.push({ scenes, count }),
      }),
    );
  });
  t.after(() => act(() => renderer.unmount()));
  const byId = (id) => renderer.root.findByProps({ 'data-testid': id });
  const change = (node, value) =>
    act(() => node.props.onChange({ target: { value, checked: value } }));
  const click = (id) => act(() => byId(id).props.onClick());
  const all = () =>
    change(byId('emotion-cuts').findAllByType('input')[0], true);
  const paste = (text) => {
    change(byId('extra-cut-source'), 'paste');
    change(byId('extra-cut-text'), text);
  };
  return { scene, original, reviews, repeats, byId, change, click, all, paste };
}

test('one review combines ten emotions and forty named cuts, preserving cards, cost and project order', (t) => {
  const f = fixture(t, { actorCount: 2 });
  f.all();
  f.paste(
    Array.from(
      { length: 40 },
      (_, i) => '포즈' + (i + 1) + '\tpose ' + (i + 1),
    ).join('\r\n'),
  );
  assert.equal(f.byId('review-cut-batch').props.disabled, true);
  f.change(f.byId('recipe-actor-target'), 'actor-1');
  assert.equal(f.byId('review-cut-batch').props.disabled, false);
  assert.match(f.byId('cut-batch-cost').children.join(''), /500 Anlas/);
  assert.equal(f.reviews.length, 0);
  f.click('review-cut-batch');
  assert.equal(f.reviews.length, 1);
  const [{ scenes, count }] = f.reviews;
  assert.equal(scenes.length, 50);
  assert.equal(count, 1);
  assert.deepEqual(f.repeats, ['1']);
  assert.deepEqual(
    scenes.map((s) => s.naming.situation),
    [
      ...emotionCuts.map((c) => c.name),
      ...Array.from({ length: 40 }, (_, i) => '포즈' + (i + 1)),
    ],
  );
  assert.equal(new Set(scenes.map((s) => s.id)).size, 50);
  for (const [index, s] of scenes.entries()) {
    const text =
      index < 10 ? emotionCuts[index].emotion : 'pose ' + (index - 9);
    const expected = structuredClone(f.original.draft);
    expected.characters[1].prompt += '\n\n' + text;
    assert.deepEqual(s.draft, expected);
    assert.equal(s.naming.number, index + 1);
    assert.equal(sceneReferences(s.draft).length, 2);
  }
  assert.deepEqual(f.scene, f.original);
  const existing = scenes.map((s) => ({ ...s, id: randomUUID() }));
  assert.deepEqual(matchRecipeScenes(existing, scenes), {
    ids: existing.map((s) => s.id),
    additions: [],
  });
});

test('a wildcard contributes only checked lines in source order and is not inserted into the base prompt', (t) => {
  const f = fixture(t, { actorCount: 0 });
  f.change(f.byId('extra-cut-source'), '카드.연출');
  f.change(f.byId('extra-cut-1'), false);
  f.click('review-cut-batch');
  const rows = f.reviews[0].scenes;
  assert.deepEqual(
    rows.map((s) => s.draft.prompt),
    ['garden, waving', 'garden, reading'],
  );
  assert.deepEqual(
    rows.map((s) => s.naming.situation),
    ['연출 01', '연출 03'],
  );
  assert.deepEqual(f.scene, f.original);
});

test('batch review checks new scene slots, length and request limits before any changes', (t) => {
  const other = Array.from({ length: 9 }, () => ({
    ...createEmptyWorkspace().scenes[0],
    id: randomUUID(),
  }));
  const f = fixture(t, { other });
  f.all();
  const blocked = () => f.byId('review-cut-batch').props.disabled;
  for (const count of [51, 50, 41, 40]) {
    f.paste(Array(count).fill('waving').join('\n'));
    assert.equal(blocked(), count !== 40);
  }
  for (const invalid of [' ', '이름\t', 'x'.repeat(4097)]) {
    f.paste(invalid);
    assert.equal(blocked(), true);
  }
  assert.deepEqual(f.reviews, []);
  assert.deepEqual(f.repeats, []);
});

test('empty extra selection explains both ways forward without hiding invalid input', (t) => {
  const f = fixture(t);
  const checkHint = (shown) => {
    const hint = f.byId('emotion-cuts').findAll(
      (el) => el.type === 'small' && el.children.join('').includes('‘없음’'),
    );
    assert.equal(hint.length, shown ? 1 : 0);
  };
  f.all();
  f.paste(' ');
  checkHint(true);
  assert.equal(f.byId('add-recipe-batch').props.disabled, true);
  assert.equal(f.byId('review-cut-batch').props.disabled, true);
  f.paste('이름\t');
  checkHint(false);
  assert.match(
    f.byId('emotion-cuts').findByProps({ role: 'alert' }).children.join(''),
    /태그/,
  );
  f.change(f.byId('extra-cut-source'), '카드.연출');
  checkHint(false);
  f.change(f.byId('extra-cuts-all'), false);
  checkHint(true);
  f.change(f.byId('extra-cut-source'), '');
  checkHint(false);
  assert.equal(f.byId('add-recipe-batch').props.disabled, false);
  f.click('add-recipe-batch');
  assert.equal(
    f.byId('scene-recipe-editor').findAllByProps({
      'data-testid': 'remove-recipe-row',
    }).length,
    10,
  );
  assert.deepEqual(f.reviews, []);
});

test('offline batch can be added to the editor without preparing or mutating the source', (t) => {
  const f = fixture(t, { canPrepare: false });
  f.all();
  f.paste('waving');
  assert.equal(f.byId('review-cut-batch').props.disabled, true);
  f.click('add-recipe-batch');
  assert.equal(
    f
      .byId('scene-recipe-editor')
      .findAllByProps({ 'data-testid': 'remove-recipe-row' }).length,
    11,
  );
  assert.deepEqual(f.scene, f.original);
  assert.deepEqual(f.reviews, []);
});

test('a long list permits a small selection beyond the first page and keeps wildcard punctuation intact', (t) => {
  const f = fixture(t);
  f.paste(
    [...Array(60).fill('wave'), '독서\t{read|study}, 1.2::book::'].join('\n'),
  );
  assert.equal(f.byId('review-cut-batch').props.disabled, true);
  f.change(f.byId('extra-cuts-all'), false);
  f.click('extra-cuts-next');
  f.change(f.byId('extra-cut-60'), true);
  f.click('review-cut-batch');
  const [{ scenes }] = f.reviews;
  assert.equal(scenes.length, 1);
  assert.equal(scenes[0].naming.situation, '독서');
  assert.equal(
    scenes[0].draft.characters[0].prompt,
    'traveler, blue coat\n\n{read|study}, 1.2::book::',
  );
});
