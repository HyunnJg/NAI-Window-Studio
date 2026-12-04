const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { registerWorkspaceBackup } = require('../main/projects/workspaceBackupIpc');
const { ProjectService } = require('../main/projects/projectService');
const { PromptLibraryStore } = require('../main/prompts/promptLibraryStore');
const { WorkspaceGeneration } = require('../main/nai/workspaceGeneration');
const { createEmptyWorkspace } = require('../renderer/generation/connectedDraft');
const { buildRecipeScenes } = require('../renderer/generation/sceneRecipe');
const { mergeBackupRecipes } = require('../renderer/generation/savedRecipes');
const { png } = require('./fixtures/nai/png.cjs');

test('portable backup opens in a fresh profile and repeats the same selected recipe with identical generation input', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdstudio-portable-'));
  const archives = path.join(root, 'backups');
  fs.mkdirSync(archives);
  let chosen = archives;
  const source = profile('source');
  const target = profile('target');
  const secondTarget = profile('multiple-recipes');
  t.after(async () => {
    await Promise.all([source.store.close(), target.store.close(), secondTarget.store.close()]);
    fs.rmSync(root, { recursive: true, force: true });
  });

  function profile(name) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    const progress = [];
    const store = new ProjectService(dir, path.resolve('src/main/projects/projectWorker.ts'),
      (completed, total) => progress.push([completed, total]));
    const library = new PromptLibraryStore(dir);
    const handlers = new Map();
    const frame = { senderFrame: {} };
    registerWorkspaceBackup({ handle: (key, handler) => handlers.set(key, handler) },
      store, library, event => event === frame, fn => fn(), async () => chosen);
    const invoke = (key, ...args) => handlers.get('workspace-backup-' + key)(frame, ...args);
    return { store, library, invoke, progress };
  }
  async function addPreset(content) {
    const { revision } = await source.library.read();
    return (await source.library.save(revision, content)).entries.at(-1);
  }
  const actor = await addPreset({ kind: 'character', name: 'Mina', prompt: 'blue coat', negativePrompt: '' });
  const style = await addPreset({ kind: 'main', name: 'Light', prompt: 'daylight', negativePrompt: 'rain', qualityTags: 'none', ucPreset: 'none' });
  await addPreset({ kind: 'character', name: 'Unused', prompt: 'unused', negativePrompt: '' });
  const { scenes, selectedSceneId } = createEmptyWorkspace();
  const content = { name: 'portable test', scenes, selectedSceneId };
  const initial = await source.store.create(content);
  const id = initial.project.id;
  const input = png();
  const asset = await source.store.importReference(id, initial.revision, input);
  const base = scenes[0];
  base.draft.reference = { ...asset, role: 'character', strength: 1, preferSameOutfit: false };
  base.draft.seedMode = 'fixed';
  base.draft.seed = '123';
  const saved = await source.store.save(id, initial.revision, content);
  const next = await source.store.addPNG(id, saved.revision, {
    sceneId: base.id, draft: base.draft, model: 'fixture', sampler: 'fixture', noiseSchedule: 'fixture', seed: 123,
  }, input);
  const picked = next.project.images[0].id;
  await source.store.setResultPicks(id, next.revision, [picked], true);
  const recipe = {
    name: 'portrait', styleId: style.id, characterIds: [actor.id],
    situations: [{ name: 'happy', setting: 'garden', emotion: 'smile' }],
    referenceByCharacter: { [actor.id]: base.id + '/' + asset.id },
  };
  const backup = await source.invoke('create', id, next.revision, [recipe]);
  assert.equal(backup.ok, true, JSON.stringify(backup));
  chosen = path.join(archives, backup.value);
  const count = ['images', 'references'].reduce((sum, name) => sum + fs.readdirSync(path.join(chosen, name)).length, 0);
  assert.deepEqual(source.progress.at(-1), [count, count]);
  const inspection = await target.invoke('inspect');
  assert.equal(inspection.ok, true, JSON.stringify(inspection));
  assert.deepEqual(target.progress.at(-1), [count, count]);
  target.progress.length = 0;
  const restored = await target.invoke('restore', inspection.value.ticket);
  assert.equal(restored.ok, true, JSON.stringify(restored));
  assert.deepEqual(target.progress.at(-1), [count, count]);
  assert.deepEqual(await target.invoke('restore', inspection.value.ticket), { ok: false, code: 'PROJECT_CONFLICT' });
  const copy = restored.value;
  assert.notEqual(copy.project.id, id);
  assert.deepEqual(copy.project.scenes, next.project.scenes);
  assert.deepEqual(copy.project.images, next.project.images);
  assert.deepEqual(await target.store.resultPicks(copy.project.id), [picked]);
  assert.deepEqual(Buffer.from(await target.store.image(copy.project.id, picked)), input);
  assert.deepEqual((await target.library.read()).entries.map(p => p.id).sort(), [actor.id, style.id].sort());
  const [loadedRecipe] = mergeBackupRecipes([], inspection.value.recipes);
  assert.deepEqual(loadedRecipe, recipe);
  // Exercise normal binding and preparation, then capture the approved body in a local stub.
  async function generate(profile, snapshot, selectedRecipe) {
    const current = snapshot.project;
    const baseScene = current.scenes.find(scene => scene.id === current.selectedSceneId);
    const [cut] = buildRecipeScenes(selectedRecipe, baseScene, (await profile.library.read()).entries, 1, randomUUID, current.scenes);
    const prepared = await profile.store.save(current.id, snapshot.revision, {
      name: current.name, selectedSceneId: cut.id, scenes: [...current.scenes, cut],
    });
    let body;
    const generator = new WorkspaceGeneration({ store: profile.store, offline: () => false,
      sendImage: async bytes => { body = Buffer.from(bytes); return input; },
    });
    const plan = await generator.prepare(current.id, prepared.revision, cut.id);
    assert.equal(plan.reference.count, 1);
    await generator.run(plan.ticket, true);
    assert.ok(body.length);
    return body;
  }
  // Restore a second archive in a separate profile before generating changes to the source revision.
  const alternate = { ...recipe, name: 'evening portrait', situations: [{ name: 'evening', setting: 'sunset', emotion: 'smile' }] };
  chosen = archives;
  const multiple = await source.invoke('create', id, next.revision, [recipe, alternate]);
  assert.equal(multiple.ok, true);
  chosen = path.join(archives, multiple.value);
  const inspected = await secondTarget.invoke('inspect');
  assert.deepEqual(inspected.value.recipes, [recipe, alternate]);
  const secondCopy = await secondTarget.invoke('restore', inspected.value.ticket);
  assert.equal(secondCopy.ok, true);
  assert.deepEqual(secondCopy.value.project.scenes, copy.project.scenes);
  await generate(secondTarget, secondCopy.value, alternate);
  assert.deepEqual(await generate(target, copy, loadedRecipe), await generate(source, next, recipe));
});

test('only the inspecting workspace can restore a backup and cancelling clears the previous inspection', async () => {
  const handlers = new Map();
  let folder = 'sample';
  let prompts = 0;
  let writes = 0;
  const store = {
    readBackup: async () => ({ project: { name: 'sample' }, revision: 'sample-revision', resources: { recipes: [], presets: [] } }),
    restoreBackup: async () => { writes++; return { project: { name: 'sample' } }; },
  };
  const first = { senderFrame: {} }, other = { senderFrame: {} };
  registerWorkspaceBackup({ handle: (key, handler) => handlers.set(key, handler) },
    store, { importBackupPresets: async (_items, commit) => commit() },
    event => event === first || event === other, fn => fn(), async () => { prompts++; return folder; });
  const inspect = handlers.get('workspace-backup-inspect');
  const restore = handlers.get('workspace-backup-restore');
  assert.deepEqual(await inspect({ senderFrame: {} }), { ok: false, code: 'PROJECT_UNTRUSTED' });
  assert.equal(prompts, 0);
  const inspected = await inspect(first);
  assert.ok(inspected.ok);
  assert.deepEqual(await restore(other, inspected.value.ticket), { ok: false, code: 'PROJECT_CONFLICT' });
  folder = undefined;
  assert.deepEqual(await inspect(first), { ok: true, value: null });
  assert.deepEqual(await restore(first, inspected.value.ticket), { ok: false, code: 'PROJECT_CONFLICT' });
  assert.equal(writes, 0);
});
