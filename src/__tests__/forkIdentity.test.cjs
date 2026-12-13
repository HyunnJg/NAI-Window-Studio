const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { initializeForkProfile } = require('../main/forkProfile');
const {
  FORK_APP_NAME,
  PRODUCT_NAME,
  FORK_APP_ID,
  FORK_EXECUTABLE,
} = require('../appIdentity');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdstudio-fork-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let name = 'sdstudio';
  const paths = { appData: root };
  return {
    root,
    paths,
    app: {
      setName: (value) => {
        name = value;
      },
      getName: () => name,
      getPath: (n) => {
        assert.notEqual(n, 'userData');
        return paths[n];
      },
      setPath: (n, v) => {
        paths[n] = v;
      },
      isReady: () => false,
    },
  };
}
test('fork runtime and builder identity agree; default profile leaves upstream files unchanged', (t) => {
  const f = fixture(t);
  for (const name of ['sdstudio', 'SDStudio']) {
    fs.mkdirSync(path.join(f.root, name), { recursive: true });
    fs.writeFileSync(
      path.join(f.root, name, 'TOKEN.txt'),
      'synthetic-original',
    );
  }
  const original = path.join(f.root, 'SDStudio', 'TOKEN.txt'),
    before = fs.statSync(original).mtimeMs;
  const selected = initializeForkProfile(f.app);
  assert.equal(f.app.getName(), FORK_APP_NAME);
  assert.equal(f.paths.userData, path.join(f.root, FORK_APP_NAME));
  assert.equal(selected.active, true);
  assert.equal(fs.readFileSync(original, 'utf8'), 'synthetic-original');
  assert.equal(fs.statSync(original).mtimeMs, before);
  const build = require('../../package.json').build;
  assert.equal(build.productName, PRODUCT_NAME);
  assert.equal(build.win.executableName, PRODUCT_NAME);
  assert.equal(build.appId, FORK_APP_ID);
  assert.equal(build.executableName, FORK_EXECUTABLE);
  assert.equal(require('../../package.json').name, FORK_EXECUTABLE);
  assert.equal(require('../../release/app/package.json').name, FORK_EXECUTABLE);
  assert.equal(require('../../package-lock.json').name, FORK_EXECUTABLE);
  assert.equal(
    require('../../release/app/package-lock.json').name,
    FORK_EXECUTABLE,
  );
  assert.equal(build.publish.owner, 'HyunnJg');
  assert.equal(build.publish.repo, 'NAI-Window-Studio');
  assert.equal(require('../../release/app/package.json').homepage,
    `https://github.com/${build.publish.owner}/${build.publish.repo}`);
  assert.equal(build.publish.releaseType, 'draft');
  assert.equal(fs.existsSync(path.join(f.paths.userData, 'auth')), false);
});
test('explicit development directory cannot overlap either production fork or original profile', (t) => {
  const f = fixture(t);
  for (const folder of [FORK_APP_NAME, 'sdstudio', 'SDStudio'])
    assert.throws(
      () => initializeForkProfile(f.app, path.join(f.root, folder, 'child')),
      /overlap/,
    );
  const explicit = path.join(f.root, 'isolated');
  initializeForkProfile(f.app, explicit);
  assert.equal(f.paths.userData, explicit);
  assert.equal(fs.existsSync(path.join(f.root, FORK_APP_NAME)), false);
});
test('default fork profile rejects a symlink to the original data', (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, 'SDStudio'));
  const original = path.join(f.root, 'SDStudio');
  const fork = path.join(f.root, FORK_APP_NAME);
  try {
    fs.symlinkSync(original, fork, 'dir');
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    fs.symlinkSync(original, fork, 'junction');
    t.diagnostic('Windows directory junction exercises the original-profile overlap check');
  }
  assert.throws(() => initializeForkProfile(f.app), /overlap/);
});
