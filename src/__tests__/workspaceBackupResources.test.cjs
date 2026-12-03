const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const {
  buildBackupResources,
  validateBackupResources,
} = require('../workspaceBackup');
const { PromptLibraryStore } = require('../main/prompts/promptLibraryStore');
const {
  readRecipes,
  storageKey,
  mergeBackupRecipes,
} = require('../renderer/generation/savedRecipes');
const { blankRecipe } = require('../renderer/generation/sceneRecipe');

const style = {
  id: randomUUID(),
  kind: 'main',
  name: '화풍',
  prompt: 'style',
  negativePrompt: '',
  qualityTags: 'none',
  ucPreset: 'none',
  deleted: false,
};
const actor = {
  id: randomUUID(),
  kind: 'character',
  name: '인물',
  prompt: 'coat',
  negativePrompt: '',
  deleted: false,
};
const referenceId = randomUUID();
const project = {
  scenes: [
    {
      id: 's',
      name: '씬',
      draft: {
        reference: { id: randomUUID() },
        additionalReferences: [{ id: referenceId }],
      },
    },
  ],
};
const recipe = {
  name: '컷',
  styleId: style.id,
  characterIds: [actor.id],
  referenceByCharacter: { [actor.id]: 's/' + referenceId },
  situations: [
    {
      name: '웃음',
      setting: 'city',
      emotion: 'smile',
      characterId: actor.id,
      cutMode: 'append',
      img2imgStrength: '0.5',
    },
  ],
};
const simple = { ...blankRecipe(), name: '기본' };
const both = [style, actor];
const inputError = { code: 'PROJECT_INPUT' };

test('backup includes exactly the presets in selected recipes and preserves modern, legacy and default reference choices', () => {
  const unused = { ...actor, id: randomUUID() };
  for (const reference of ['s/' + referenceId, referenceId, '', 'none']) {
    const selected = {
      ...recipe,
      referenceByCharacter: { [actor.id]: reference },
    };
    const result = buildBackupResources(
      [selected, simple],
      [style, unused, actor],
      project,
    );
    assert.deepEqual(result, { recipes: [selected, simple], presets: both });
    assert.deepEqual(validateBackupResources(result, project), result);
    result.recipes[0].situations[0].emotion = 'edited';
    assert.equal(selected.situations[0].emotion, 'smile');
  }
  assert.deepEqual(buildBackupResources([simple], both, project), {
    recipes: [simple],
    presets: [],
  });
  assert.throws(
    () =>
      validateBackupResources(
        { recipes: [simple], presets: [unused] },
        project,
      ),
    inputError,
  );
});

test('missing or wrong-kind presets, changed scene/card associations and unexpected fields cannot be restored', () => {
  for (const [recipes, presets] of [
    [[recipe], [style]],
    [[recipe], [actor, { ...style, deleted: true }]],
    [[{ ...recipe, styleId: actor.id }], both],
    [[recipe], [style, actor, actor]],
    [[recipe, recipe], both],
    [
      [
        {
          ...recipe,
          referenceByCharacter: { [actor.id]: 'wrong-scene/' + referenceId },
        },
      ],
      both,
    ],
    [[{ ...recipe, referenceByCharacter: { [actor.id]: 's/missing' } }], both],
    [[{ ...recipe, referenceByCharacter: false }], both],
    [[{ ...recipe, path: '/private' }], both],
    [
      [
        {
          ...recipe,
          situations: [{ ...recipe.situations[0], token: 'private' }],
        },
      ],
      both,
    ],
    [
      [
        {
          ...recipe,
          situations: [{ ...recipe.situations[0], characterId: false }],
        },
      ],
      both,
    ],
    [
      [
        {
          ...recipe,
          situations: [{ ...recipe.situations[0], img2imgStrength: '2' }],
        },
      ],
      both,
    ],
    [
      [{ ...recipe, situations: [{ ...recipe.situations[0], included: 0 }] }],
      both,
    ],
  ]) {
    assert.throws(
      () => validateBackupResources({ recipes, presets }, project),
      inputError,
    );
  }
  assert.throws(
    () =>
      validateBackupResources(
        { recipes: [], presets: [], account: 'private' },
        project,
      ),
    inputError,
  );
  const large = Array.from({ length: 20 }, (_, i) => ({
    ...simple,
    name: String(i),
    situations: Array(60).fill({
      name: '',
      setting: '가'.repeat(4096),
      emotion: '',
    }),
  }));
  assert.throws(() => buildBackupResources(large, [], project), {
    code: 'PROJECT_LIMIT',
  });
});

test('local recipe merge keeps unrelated entries, ignores object field order, and preserves cut order and original values on conflict', () => {
  const local = [simple];
  const merged = mergeBackupRecipes(local, [recipe]);
  assert.deepEqual(merged, [simple, recipe]);
  const reordered = Object.fromEntries(Object.entries(recipe).reverse());
  assert.equal(mergeBackupRecipes(merged, [reordered]), merged);
  assert.throws(
    () => mergeBackupRecipes(merged, [{ ...recipe, styleId: '' }]),
    { code: 'PROJECT_CONFLICT' },
  );
  const ordered = {
    ...recipe,
    situations: [...recipe.situations, simple.situations[0]],
  };
  assert.throws(() => mergeBackupRecipes([ordered, recipe], [recipe]), {
    code: 'PROJECT_CONFLICT',
  });
  assert.throws(
    () =>
      mergeBackupRecipes(
        [ordered],
        [{ ...ordered, situations: [...ordered.situations].reverse() }],
      ),
    { code: 'PROJECT_CONFLICT' },
  );
  merged[1].situations[0].emotion = 'edited';
  assert.equal(recipe.situations[0].emotion, 'smile');
  assert.deepEqual(local, [simple]);
});

test('stored recipes retain v2 precedence and v1 fallback; malformed storage fails before merge', (t) => {
  const entries = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => entries.get(key) ?? null },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  entries.set('sdstudio.scene-recipes.v1', JSON.stringify([recipe]));
  assert.deepEqual(readRecipes(), [recipe]);
  entries.set(storageKey, JSON.stringify([simple]));
  assert.deepEqual(readRecipes(), [simple]);
  entries.set(storageKey, '{');
  assert.throws(readRecipes);
});

async function library(t) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), 'sdstudio-backup-presets-'),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return {
    store: new PromptLibraryStore(directory),
    folder: path.join(directory, 'prompt-library'),
  };
}

test('preset import is additive, stable across repeated restore, and same-ID content or trash conflicts block the project callback', async (t) => {
  const { store, folder } = await library(t);
  const prior = await store.importBackupPresets([style]);
  const snapshot = await store.importBackupPresets([actor]);
  assert.deepEqual(snapshot.entries, both);
  let commits = 0;
  const commit = async () => {
    commits += 1;
  };
  const reordered = Object.fromEntries(Object.entries(actor).reverse());
  assert.deepEqual(
    await store.importBackupPresets([reordered], commit),
    snapshot,
  );
  assert.equal(commits, 1);
  const file = path.join(folder, 'library.v1.json');
  const bytes = await fs.readFile(file);
  await assert.rejects(
    store.importBackupPresets(
      [
        { ...actor, id: randomUUID() },
        { ...style, prompt: 'changed' },
      ],
      commit,
    ),
    { code: 'LIBRARY_CONFLICT' },
  );
  assert.deepEqual(await fs.readFile(file), bytes);
  assert.equal(commits, 1);
  const deleted = await store.setDeleted(snapshot.revision, actor.id, true);
  await assert.rejects(store.importBackupPresets([actor], commit), {
    code: 'LIBRARY_CONFLICT',
  });
  assert.deepEqual(await store.read(), deleted);
  assert.equal(commits, 1);
  assert.notEqual(prior.revision, snapshot.revision);
});

test('project failure leaves staged additions unpublished and a queued retry can finish', async (t) => {
  const { store, folder } = await library(t);
  const previous = await store.importBackupPresets([style]);
  const bytes = await fs.readFile(path.join(folder, 'library.v1.json'));
  await assert.rejects(
    store.importBackupPresets([actor], async () => {
      assert.deepEqual(
        await fs.readFile(path.join(folder, 'library.v1.json')),
        bytes,
      );
      throw Error('project restore failed');
    }),
    /project restore failed/,
  );
  assert.deepEqual(await store.read(), previous);
  assert.deepEqual(await fs.readdir(folder), ['library.v1.json']);
  const [first, again] = await Promise.all([
    store.importBackupPresets([actor]),
    store.importBackupPresets([actor]),
  ]);
  assert.deepEqual(first, again);
  assert.deepEqual(again.entries, both);
});

test('library byte capacity is checked before the project callback', async (t) => {
  const { store, folder } = await library(t);
  const large = Array.from({ length: 12 }, () => ({
    ...actor,
    id: randomUUID(),
    prompt: '가'.repeat(65536),
  }));
  let committed = false;
  await assert.rejects(
    store.importBackupPresets(large, async () => {
      committed = true;
    }),
    { code: 'LIBRARY_LIMIT' },
  );
  assert.equal(committed, false);
  assert.deepEqual(await fs.readdir(folder), []);
});
