const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const sharp = require('sharp');
const { ProjectStore } = require('../main/projects/projectStore');
const {
  createConnectedWorkspaceState,
} = require('../renderer/generation/connectedDraft');
const {
  snapshotWorkspaceScenes,
} = require('../renderer/preview/workspaceDraft');
const { png } = require('./fixtures/nai/png.cjs');

const empty = { recipes: [], presets: [] };
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdstudio-backup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const profile = path.join(root, 'profile'),
    restoreProfile = path.join(root, 'fresh-profile');
  const store = new ProjectStore(profile),
    dest = new ProjectStore(restoreProfile);
  const state = createConnectedWorkspaceState();
  const content = {
    name: '합성 작업실',
    selectedSceneId: state.selectedSceneId,
    scenes: snapshotWorkspaceScenes(state),
  };
  const first = store.create(content);
  const id = first.project.id;
  const input = {
    sceneId: content.selectedSceneId,
    draft: content.scenes[0].draft,
    seed: 0,
    model: 'fixture',
    sampler: 'fixture',
    noiseSchedule: 'fixture',
  };
  const directory = path.join(profile, 'projects-v1', id);
  const bundle = (revision) =>
    path.join(root, store.writeBackup(root, id, revision, empty));
  return {
    root,
    profile,
    restoreProfile,
    store,
    dest,
    content,
    first,
    id,
    input,
    directory,
    bundle,
  };
}

test('portable current snapshot retains hidden result picks, original image bytes and references used only by a generation record', async (t) => {
  const f = fixture(t);
  const jpeg = await sharp(png()).jpeg().toBuffer();
  const asset = await f.store.importReference(f.id, f.first.revision, jpeg);
  const reference = {
    ...asset,
    role: 'character',
    strength: 1,
    preferSameOutfit: false,
  };
  const saved = f.store.addPNG(
    f.id,
    f.first.revision,
    { ...f.input, draft: { ...f.input.draft, reference } },
    png(),
  );
  const image = saved.project.images[0];
  f.store.setResultPicks(f.id, saved.revision, [image.id], true);
  const hidden = f.store.setImageDeleted(f.id, saved.revision, image.id, true);
  fs.writeFileSync(
    path.join(f.directory, 'images', sha(Buffer.from('orphan')) + '.png'),
    'orphan',
  );
  fs.writeFileSync(
    path.join(f.directory, 'TOKEN.txt'),
    'synthetic private file',
  );
  const folder = f.bundle(hidden.revision);
  assert.deepEqual(fs.readdirSync(folder).sort(), [
    'backup.json',
    'images',
    'project.json',
    'references',
    'resources.json',
    'result-picks.v1.json',
  ]);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'images')), [
    image.sha256 + '.png',
  ]);
  assert.deepEqual(
    fs.readFileSync(
      path.join(folder, 'references', asset.sourceHash + '.jpeg'),
    ),
    jpeg,
  );
  assert.deepEqual(
    fs.readFileSync(path.join(folder, 'references', asset.uploadHash + '.png')),
    fs.readFileSync(
      path.join(f.directory, 'references', asset.uploadHash + '.png'),
    ),
  );
  const preview = f.dest.readBackup(folder);
  assert.deepEqual(preview.project, hidden.project);
  assert.deepEqual(preview.resources, empty);
  assert.throws(() => f.dest.restoreBackup(folder, '0'.repeat(64)), {
    code: 'PROJECT_CONFLICT',
  });
  const restored = f.dest.restoreBackup(folder, preview.revision);
  const id = restored.project.id;
  assert.notEqual(id, f.id);
  assert.deepEqual(f.dest.open(id), restored);
  assert.deepEqual({ ...restored.project, id: f.id }, hidden.project);
  assert.deepEqual(f.dest.history(id), []);
  assert.deepEqual(f.dest.resultPicks(id), [image.id]);
  assert.deepEqual(Buffer.from(f.dest.image(id, image.id)), png());
  assert.equal(f.dest.save(id, restored.revision, f.content).revision, restored.revision);
  assert.deepEqual(f.dest.restoreBackup(folder, preview.revision), restored);
  assert.equal(f.dest.list().length, 1);
  f.dest.save(id, restored.revision, { ...f.content, name: '복원 뒤 수정' });
  assert.throws(() => f.dest.restoreBackup(folder, preview.revision), {
    code: 'PROJECT_CONFLICT',
  });
  assert.equal(f.dest.open(id).project.name, '복원 뒤 수정');
  assert.deepEqual(f.store.open(f.id), hidden);
});

test('changed picks, trashed destinations, and a foreign existing ID never get replaced by a retry', (t) => {
  const f = fixture(t);
  const withImage = f.store.addPNG(f.id, f.first.revision, f.input, png());
  const folder = f.bundle(withImage.revision),
    preview = f.dest.readBackup(folder);
  const restored = f.dest.restoreBackup(folder, preview.revision),
    id = restored.project.id;
  f.dest.setResultPicks(
    id,
    restored.revision,
    [withImage.project.images[0].id],
    true,
  );
  assert.throws(() => f.dest.restoreBackup(folder, preview.revision), {
    code: 'PROJECT_CONFLICT',
  });
  assert.equal(f.dest.resultPicks(id).length, 1);
  f.dest.trashProject(id);
  assert.throws(() => f.dest.restoreBackup(folder, preview.revision), {
    code: 'PROJECT_BACKUP_TRASH_CONFLICT',
  });
  assert.equal(f.dest.list().length, 0);
  const foreign = f.dest.create(f.content);
  const file = path.join(folder, 'backup.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      ...JSON.parse(fs.readFileSync(file)),
      backupId: foreign.project.id,
    }),
  );
  const modified = f.dest.readBackup(folder);
  assert.throws(() => f.dest.restoreBackup(folder, modified.revision), {
    code: 'PROJECT_CONFLICT',
  });
  assert.deepEqual(f.dest.open(foreign.project.id), foreign);
});

test('space checks count each physical file once and reopening a restore needs no second copy', (t) => {
  const f = fixture(t);
  const saved = f.store.addPNG(f.id, f.first.revision, f.input, png());
  const duplicate = f.store.addPNG(f.id, saved.revision, f.input, png());
  const folder = f.bundle(duplicate.revision);
  const preview = f.dest.readBackup(folder);
  const files = fs.readdirSync(folder, { recursive: true })
    .map(name => fs.statSync(path.join(folder, name))).filter(stat => stat.isFile());
  const required = files.reduce((sum, file) => sum + file.size, 0);
  let available = required - 1;
  t.mock.method(fs, 'statfsSync', () => ({ bsize: 1, bavail: available }));
  assert.throws(() => f.bundle(duplicate.revision), { code: 'PROJECT_DISK_FULL' });
  available = required;
  assert.ok(fs.existsSync(f.bundle(duplicate.revision)));
  available = 0;
  assert.throws(() => f.store.copy(f.id, duplicate.revision, f.content), { code: 'PROJECT_DISK_FULL' });
  assert.equal(f.store.list().length, 1);
  assert.throws(() => f.dest.restoreBackup(folder, preview.revision), { code: 'PROJECT_DISK_FULL' });
  assert.deepEqual(f.dest.list(), []);
  assert.deepEqual(fs.readdirSync(path.join(f.restoreProfile, 'projects-v1')), []);
  available = required;
  assert.equal(f.store.copy(f.id, duplicate.revision, f.content).project.images.length, 2);
  const restored = f.dest.restoreBackup(folder, preview.revision);
  available = 0;
  assert.equal(f.dest.restoreBackup(folder, preview.revision).project.id, restored.project.id);
});

test('an unavailable space estimate permits backup and an actual full drive cleans up the partial copy', (t) => {
  const f = fixture(t);
  const saved = f.store.addPNG(f.id, f.first.revision, f.input, png());
  t.mock.method(fs, 'statfsSync', () => { throw Error('estimate unavailable'); });
  const complete = f.bundle(saved.revision);
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', (filename, ...args) => {
    if (args[0] === 'wx' && path.basename(filename) === 'project.json')
      throw Object.assign(Error('drive full'), { code: 'ENOSPC' });
    return open(filename, ...args);
  });
  assert.throws(() => f.bundle(saved.revision), { code: 'PROJECT_DISK_FULL' });
  assert.deepEqual(fs.readdirSync(f.root).filter(name => name.includes('sdstudio-backup')), [path.basename(complete)]);
});

test('rejects stale sources, internal destinations, changed files, unlisted picks and hard-linked assets without publishing partial work', (t) => {
  const f = fixture(t);
  const saved = f.store.addPNG(f.id, f.first.revision, f.input, png());
  assert.throws(() => f.bundle(f.first.revision), { code: 'PROJECT_CONFLICT' });
  assert.throws(
    () => f.store.writeBackup(f.directory, f.id, saved.revision, empty),
    { code: 'PROJECT_INPUT' },
  );
  const folder = f.bundle(saved.revision);
  const { revision } = f.dest.readBackup(folder);
  const name = saved.project.images[0].sha256 + '.png';
  const asset = path.join(folder, 'images', name);
  fs.writeFileSync(asset, Buffer.alloc(png().length));
  assert.throws(() => f.dest.readBackup(folder), { code: 'PROJECT_CORRUPT' });
  assert.throws(() => f.dest.restoreBackup(folder, revision), {
    code: 'PROJECT_CORRUPT',
  });
  assert.deepEqual(
    fs.readdirSync(path.join(f.restoreProfile, 'projects-v1')),
    [],
  );
  fs.unlinkSync(asset);
  fs.linkSync(path.join(f.directory, 'images', name), asset);
  assert.throws(() => f.dest.readBackup(folder), { code: 'PROJECT_CORRUPT' });
  assert.throws(() => f.bundle(saved.revision), { code: 'PROJECT_CORRUPT' });
  assert.ok(
    !fs
      .readdirSync(f.root)
      .some((file) => file.startsWith('.sdstudio-backup-')),
  );
  fs.unlinkSync(asset);
  fs.writeFileSync(asset, png());
  const picksFile = path.join(folder, 'result-picks.v1.json');
  const unknown = JSON.stringify([randomUUID()]);
  fs.writeFileSync(picksFile, unknown);
  assert.throws(() => f.dest.readBackup(folder), { code: 'PROJECT_CORRUPT' });
  const header = path.join(folder, 'backup.json');
  fs.writeFileSync(
    header,
    JSON.stringify({
      ...JSON.parse(fs.readFileSync(header)),
      picksHash: sha(unknown),
    }),
  );
  assert.throws(() => f.dest.readBackup(folder), { code: 'PROJECT_CORRUPT' });
  assert.deepEqual(f.dest.list(), []);
});

test('linked asset directories cannot substitute files, and a chosen folder through an alias cannot put a backup inside the profile', (t) => {
  const f = fixture(t);
  const saved = f.store.addPNG(f.id, f.first.revision, f.input, png());
  const alias = path.join(f.root, 'alias');
  fs.symlinkSync(f.profile, alias, 'junction');
  assert.throws(
    () =>
      f.store.writeBackup(
        path.join(alias, 'projects-v1'),
        f.id,
        saved.revision,
        empty,
      ),
    { code: 'PROJECT_INPUT' },
  );
  const folder = f.bundle(saved.revision);
  const preview = f.dest.readBackup(folder);
  const images = path.join(folder, 'images'),
    outside = path.join(f.root, 'elsewhere');
  fs.renameSync(images, outside);
  fs.symlinkSync(outside, images, 'junction');
  assert.throws(() => f.dest.readBackup(folder), { code: 'PROJECT_CORRUPT' });
  assert.throws(() => f.dest.restoreBackup(folder, preview.revision), {
    code: 'PROJECT_CORRUPT',
  });
  assert.deepEqual(f.dest.list(), []);
  assert.deepEqual(
    fs.readFileSync(
      path.join(outside, saved.project.images[0].sha256 + '.png'),
    ),
    png(),
  );
});
