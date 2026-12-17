const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { readConfig, registerPreferences } = require('../main/config');

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-preferences-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'config.json');
  const original = {
    saveLocation: path.join(root, 'old-store'),
    refreshImage: true,
    useLocalBgRemoval: true,
    whiteMode: true,
    workspaceLanguage: 'ko',
    oldSetting: { keep: 42 },
  };
  fs.writeFileSync(file, JSON.stringify(original));
  const handlers = new Map();
  const frame = {};
  const queries = [];
  registerPreferences(
    { handle: (key, handler) => handlers.set(key, handler) },
    (event) => event === frame,
    file,
    await readConfig(file),
    (query) => {
      queries.push(query);
      return [{ word: query }];
    },
  );
  return { file, original, handlers, frame, queries };
}

test('preload exposes typed preferences and tags without a generic IPC bridge', async (t) => {
  const { file, original, handlers, frame, queries } = await fixture(t);
  const load = Module._load;
  let bridge;
  try {
    Module._load = function (name, ...args) {
      if (name === 'electron')
        return {
          contextBridge: {
            exposeInMainWorld: (key, value) => {
              assert.equal(key, 'electron');
              bridge = value;
            },
          },
          ipcRenderer: {
            invoke: async (key, ...values) =>
              handlers.get(key)(frame, ...values),
          },
        };
      return load.call(this, name, ...args);
    };
    require('../main/preload');
  } finally {
    Module._load = load;
  }
  assert.equal('ipcRenderer' in bridge, false);
  assert.deepEqual(await bridge.preferences.read(), {
    workspaceLanguage: 'ko',
    whiteMode: true,
    workspaceTheme: undefined,
  });
  assert.deepEqual(await bridge.searchTags('short hair'), [
    { word: 'short hair' },
  ]);
  assert.deepEqual(queries, ['short hair']);
  await Promise.all([
    bridge.preferences.save({ workspaceLanguage: 'ja' }),
    bridge.preferences.save({ workspaceTheme: 'dark', whiteMode: false }),
  ]);
  const saved = await readConfig(file);
  assert.deepEqual(saved, {
    ...original,
    workspaceLanguage: 'ja',
    workspaceTheme: 'dark',
    whiteMode: false,
  });
  assert.equal(fs.existsSync(original.saveLocation), false);
});

test('foreign frames and changes outside the two preference shapes cannot read, write or search', async (t) => {
  const { file, original, handlers, frame, queries } = await fixture(t);
  const save = handlers.get('workspace-preferences-save');
  const search = handlers.get('workspace-search-tags');
  assert.throws(() => handlers.get('workspace-preferences-read')({}));
  assert.throws(() => save({}, { workspaceLanguage: 'en' }));
  assert.throws(() => search({}, 'smile'));
  assert.throws(() => search(frame, 1));
  for (const input of [
    null,
    [],
    {},
    { workspaceLanguage: 'fr' },
    Object.assign(Object.create({ workspaceLanguage: 'en' }), {
      saveLocation: 'new',
    }),
    Object.assign(Object.create({ whiteMode: true }), {
      workspaceTheme: 'dark',
      other: 1,
    }),
    { workspaceLanguage: 'en', saveLocation: 'new' },
    { workspaceTheme: 'dark' },
    { workspaceTheme: 'sky', whiteMode: 'yes' },
    { workspaceTheme: 'invalid', whiteMode: true },
  ])
    assert.throws(() => save(frame, input));
  assert.deepEqual(queries, []);
  assert.deepEqual(await readConfig(file), original);
});

test('a failed preferences write leaves memory intact and the next save can succeed', async (t) => {
  const { file, original, handlers, frame } = await fixture(t);
  const save = handlers.get('workspace-preferences-save');
  const replace = t.mock.method(fs.promises, 'rename', () => {
    throw Error('simulated replacement failure');
  });
  await assert.rejects(
    save(frame, { workspaceLanguage: 'en' }),
    /replacement failure/,
  );
  replace.mock.restore();
  assert.deepEqual(await readConfig(file), original);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['config.json']);
  assert.equal(
    handlers.get('workspace-preferences-read')(frame).workspaceLanguage,
    'ko',
  );
  await save(frame, { workspaceTheme: 'sky', whiteMode: true });
  assert.equal((await readConfig(file)).workspaceLanguage, 'ko');
});
