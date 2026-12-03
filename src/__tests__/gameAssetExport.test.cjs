const assert = require('node:assert/strict');
const test = require('node:test');
const {
  gameAssetFilename,
  initialGameAssetRows,
  suggestedExpressionId,
  validateGameAssetRows,
} = require('../gameAssetExport');

const row = {
  imageId: 'a',
  characterId: '여름-A',
  expressionId: 'joy_2',
  variant: 1,
};
const next = { ...row, imageId: 'b', variant: 2 };

test('portable asset filenames keep the entered IDs, pad variants, and cover exactly the selected images', () => {
  assert.equal(gameAssetFilename(row), '여름-A_joy_2_01.png');
  assert.equal(
    gameAssetFilename({ ...row, variant: 999 }),
    '여름-A_joy_2_999.png',
  );
  assert.equal(validateGameAssetRows([next, row], ['a', 'b']), undefined);
  for (const [rows, ids] of [
    [[], []],
    [null, ['a']],
    [[row], null],
    [[null], ['a']],
    [[row], ['a', 'b']],
    [
      [row, next],
      ['a', 'a'],
    ],
    [
      [row, row],
      ['a', 'b'],
    ],
    [[row], ['b']],
    [[{ ...row, imageId: '' }], ['']],
    [[{ ...row, prompt: 'private' }], ['a']],
    [[{ imageId: 'a', characterId: 'A', variant: 1 }], ['a']],
  ]) {
    assert.equal(typeof validateGameAssetRows(rows, ids), 'string');
  }
});

test('supplemental cuts respect normalized remembered names and restored rows are independent', () => {
  const { createGameAssetSession, restoreGameAssetRows } = require('../renderer/generation/gameAssetSession');
  const session = createGameAssetSession();
  const saved = { imageId: 'old', characterId: '민아'.normalize('NFD'), expressionId: '기쁨', variant: 1 };
  session.cuts.set('old', { draft: saved, expressionEdit: '기쁨'.normalize('NFD') });
  const scenes = [{ id: 's', name: '촬영 · 민아 · 기쁨' }];
  const images = ['new', 'old'].map(id => ({
    id, sceneId: 's', draft: { characters: [{ enabled: true, prompt: 'actor' }] },
  }));
  const [extra, restored] = restoreGameAssetRows(session, images, scenes);
  assert.equal(gameAssetFilename(extra), '민아_기쁨_02.png');
  assert.deepEqual(restored, saved);
  restored.variant = 9;
  assert.equal(session.cuts.get('old').draft.variant, 1);
});

test('unsafe path components, reserved names, overlong names and invalid variants are rejected', () => {
  for (const id of [
    '',
    ' ',
    '../민아',
    'C:가',
    '가/나',
    '가\\나',
    '가.',
    '가 ',
    'CON',
    'pRn',
    'aux',
    'NUL',
    'COM1',
    'LPT9',
    'a\0b',
    '기'.repeat(33),
  ]) {
    for (const field of ['characterId', 'expressionId'])
      assert.equal(
        typeof validateGameAssetRows([{ ...row, [field]: id }], ['a']),
        'string',
        id,
      );
  }
  for (const variant of [0, -1, 1000, 1.5, '1', null, NaN, Infinity])
    assert.equal(
      typeof validateGameAssetRows([{ ...row, variant }], ['a']),
      'string',
    );
  const long = '각'.normalize('NFD').repeat(32);
  assert.equal(
    validateGameAssetRows(
      [{ ...row, characterId: long, expressionId: long }],
      ['a'],
    ),
    undefined,
  );
});

test('collisions are checked on the full normalized filename, including underscores across ID boundaries', () => {
  for (const [first, second] of [
    [
      { characterId: 'A_B', expressionId: 'C' },
      { characterId: 'A', expressionId: 'B_C' },
    ],
    [
      { characterId: '서리', expressionId: 'JOY' },
      { characterId: '서리'.normalize('NFD'), expressionId: 'joy' },
    ],
  ]) {
    const rows = [
      { ...row, ...first },
      { ...row, ...second, imageId: 'b' },
    ];
    assert.match(validateGameAssetRows(rows, ['a', 'b']), /중복/);
    assert.equal(
      validateGameAssetRows([{ ...rows[0], variant: 2 }, rows[1]], ['a', 'b']),
      undefined,
    );
    assert.equal(
      gameAssetFilename(rows[1]),
      (second.characterId + '_' + second.expressionId + '_01.png').normalize(
        'NFC',
      ),
    );
  }
});

test('built-in expressions have stable English export IDs independent of prompt tags', () => {
  const { emotionCuts } = require('../workspaceEmotionCuts');
  assert.deepEqual(
    emotionCuts.map(({ name }) =>
      suggestedExpressionId(name.normalize('NFD'), 'en'),
    ),
    [
      'happy',
      'sad',
      'angry',
      'scared',
      'surprised',
      'disgusted',
      'trusting',
      'expectant',
      'embarrassed',
      'jealous',
    ],
  );
  assert.equal(suggestedExpressionId('사용자 표정', 'en'), '');
  const [row] = initialGameAssetRows(
    [
      {
        id: 'test',
        sceneId: 'scene',
        draft: { characters: [{ enabled: true, prompt: 'actor' }] },
      },
    ],
    [{ id: 'scene', name: '초상 · 여름 · 신뢰'.normalize('NFD') }],
  );
  assert.deepEqual(row, {
    imageId: 'test',
    characterId: '여름',
    expressionId: '신뢰',
    variant: 1,
  });
});

test('recipe scene labels suggest asset IDs; prompts, missing names, multiple actors and imported filenames do not supply identities', () => {
  const { buildRecipeScenes } = require('../renderer/generation/sceneRecipe');
  const {
    createConnectedWorkspaceState,
  } = require('../renderer/generation/connectedDraft');
  const base = createConnectedWorkspaceState().scenes[0];
  let index = 0;
  const scenes = buildRecipeScenes(
    {
      name: '초상',
      styleId: '',
      characterIds: ['preset'],
      situations: ['기쁨', '분노', '카페'].map((name) => ({
        name,
        setting: '',
        emotion: '',
      })),
    },
    base,
    [
      {
        id: 'preset',
        kind: 'character',
        name: '여름',
        prompt: 'red coat, sad',
        negativePrompt: '',
      },
    ],
    10,
    () => String(++index),
  );
  const images = [0, 1, 0, 2].map((s, i) => ({
    id: 'result-' + i,
    sceneId: scenes[s].id,
    draft: scenes[s].draft,
  }));
  const group = {
    id: 'group',
    sceneId: scenes[0].id,
    draft: { characters: Array(2).fill(scenes[0].draft.characters[0]) },
  };
  const missing = { ...images[0], id: 'missing', sceneId: 'gone' };
  const imported = {
    origin: 'v3-pick',
    id: 'old',
    sceneId: 'gone',
    sourceScene: '놀람',
    filename: '민아_happy_01.png',
  };
  const rows = initialGameAssetRows(
    [...images, group, missing, imported],
    scenes,
  );
  assert.deepEqual(
    rows.map(({ characterId, expressionId, variant }) => [
      characterId,
      expressionId,
      variant,
    ]),
    [
      ['여름', '기쁨', 1],
      ['여름', '분노', 1],
      ['여름', '기쁨', 2],
      ['여름', '', 1],
      ['', '기쁨', 1],
      ['', '', 1],
      ['', '놀람', 1],
    ],
  );
});
