const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const webpack = require('webpack');
const BundleLicensePlugin = require('../../.erb/scripts/bundle-license-plugin.cjs');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdstudio-notice-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (name, text) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const lock = '{"packages":{}}\n';
  put('package-lock.json', lock);
  put(
    'LICENSES/electron-react-boilerplate.txt',
    fs.readFileSync(
      path.resolve(__dirname, '../../LICENSES/electron-react-boilerplate.txt'),
    ),
  );
  put('CREDITS.md', 'Synthetic credits.\n');
  put('LICENSE', 'Synthetic fork license.\n');
  put('LICENSES/tagcomplete-MIT.txt', 'Synthetic tag data notice.\n');
  put('entry.js', 'import {value} from "foo"; console.log(value);');
  for (const name of ['foo', 'bar', 'unused']) {
    put(
      `node_modules/${name}/package.json`,
      JSON.stringify({
        name,
        version: '1.0.0',
        type: 'module',
        license: 'MIT',
        main: 'index.js',
      }),
    );
    put(
      `node_modules/${name}/LICENSE`,
      Buffer.from(`Notice for ${name}\r\nKeep original bytes.\r\n`),
    );
  }
  put(
    'node_modules/foo/index.js',
    'import {value as other} from "bar"; export const value=other+1;',
  );
  put('node_modules/bar/index.js', 'export const value=2;');
  put('node_modules/unused/index.js', 'throw Error("never included");');
  put(
    'release/app/node_modules/missing/package.json',
    JSON.stringify({ name: 'missing', version: '1.0.0', license: 'ISC' }),
  );
  put(
    'release/app/node_modules/readme-only/package.json',
    JSON.stringify({ name: 'readme-only', version: '1.0.0', license: 'MIT' }),
  );
  put(
    'release/app/node_modules/readme-only/README.md',
    fs.readFileSync(
      path.resolve(__dirname, '../../LICENSES/electron-react-boilerplate.txt'),
    ),
  );
  put(
    '.erb/scripts/notice-package-identity.cjs',
    fs.readFileSync(
      path.resolve(__dirname, '../../.erb/scripts/notice-package-identity.cjs'),
    ),
  );
  put(
    'release/app/node_modules/missing/types/embedded/package.json',
    JSON.stringify({ name: 'embedded', version: '1.0.0', license: 'MIT' }),
  );
  put(
    'release/app/node_modules/missing/types/embedded/LICENSE',
    fs.readFileSync(
      path.resolve(__dirname, '../../LICENSES/electron-react-boilerplate.txt'),
    ),
  );
  put(
    'docs/licenses/APP_LICENSE_STATUS.md',
    'Fixture scope: unresolved native-style notice.\n',
  );
  put(
    '.erb/scripts/collect-bundle-notices.cjs',
    fs.readFileSync(
      path.resolve(__dirname, '../../.erb/scripts/collect-bundle-notices.cjs'),
    ),
  );
  const output = path.join(root, 'release/app/dist/renderer');
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      context: root,
      mode: 'production',
      target: 'node',
      entry: './entry.js',
      output: { path: output, filename: 'renderer.js' },
      optimization: { concatenateModules: true },
      plugins: [new BundleLicensePlugin('renderer')],
    });
    compiler.run((error, stats) =>
      compiler.close(() => {
        if (error) reject(error);
        else if (stats.hasErrors())
          reject(new Error(stats.toString('errors-only')));
        else resolve();
      }),
    );
  });
  put(
    'release/app/dist/main/bundle-licenses.json',
    JSON.stringify({
      formatVersion: 1,
      compiler: 'fixture-main',
      assets: [],
      packages: [],
      lockSha256: hash(lock),
    }),
  );
  const run = () =>
    spawnSync(process.execPath, ['.erb/scripts/collect-bundle-notices.cjs'], {
      cwd: root,
      encoding: 'utf8',
    });
  return { root, put, run, output };
}

test('actual compilation includes concatenated dependencies, excludes unused packages, and preserves notice bytes', async (t) => {
  const { root, run, output } = await fixture(t);
  const graph = JSON.parse(
    fs.readFileSync(path.join(output, 'bundle-licenses.json')),
  );
  assert.deepEqual(graph.packages.map((p) => p.name).sort(), ['bar', 'foo']);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const folder = path.join(root, '.erb/generated/notices');
  const index = JSON.parse(fs.readFileSync(path.join(folder, 'index.json')));
  assert.deepEqual(
    index.unresolved.map((p) => p.name),
    ['missing'],
  );
  for (const item of index.packages.filter((p) => p.notices.length))
    for (const notice of item.notices) {
      const original = fs.readFileSync(path.join(root, notice.source));
      assert.deepEqual(
        fs.readFileSync(path.join(folder, notice.copy)),
        original,
      );
      assert.equal(hash(original), notice.sha256);
    }
  assert.equal(
    index.packages.find((p) => p.name === 'readme-only').notices[0].basis,
    'readme-with-MIT-grant-text',
  );
  assert.ok(
    index.packages
      .find((p) => p.name === 'embedded')
      .origins.includes('embedded-runtime-metadata'),
  );
  const first = fs.readFileSync(path.join(folder, 'index.json'));
  assert.equal(run().status, 0);
  assert.deepEqual(fs.readFileSync(path.join(folder, 'index.json')), first);
});

test('a changed bundle is rejected before replacing an existing notice collection', async (t) => {
  const { root, run, output } = await fixture(t);
  assert.equal(run().status, 0);
  const index = path.join(root, '.erb/generated/notices/index.json');
  const before = fs.readFileSync(index);
  fs.appendFileSync(
    path.join(output, 'renderer.js'),
    '\n// changed after build\n',
  );
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Bundle changed/);
  assert.deepEqual(fs.readFileSync(index), before);
});

test('a changed dependency package is rejected instead of using mismatched notices', async (t) => {
  const { put, run } = await fixture(t);
  put(
    'node_modules/foo/package.json',
    JSON.stringify({ name: 'foo', version: '2.0.0', license: 'MIT' }),
  );
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Bundled package changed/);
});

test('modern split-libvips and Windows combined sharp README and versions are preserved as vendor evidence without pretending they are MIT notices', async (t) => {
  const { root, put, run } = await fixture(t);
  for (const name of ['sharp-libvips-synthetic', 'sharp-win32-synthetic']) {
    const relative = `release/app/node_modules/@img/${name}`;
    put(
      `${relative}/package.json`,
      JSON.stringify({
        name: `@img/${name}`,
        version: '1.0.0',
        license: 'LGPL-3.0-or-later',
      }),
    );
    put(
      `${relative}/README.md`,
      'Synthetic vendor license table\r\nLGPL test evidence, no permission inference.\r\n',
    );
    put(`${relative}/versions.json`, '{"synthetic-library":"1.0.0"}\n');
    assert.equal(run().status, 0);
    const folder = path.join(root, '.erb/generated/notices');
    const index = JSON.parse(fs.readFileSync(path.join(folder, 'index.json')));
    const vendor = index.vendors.filter((item) =>
      item.source.startsWith(relative),
    );
    assert.equal(vendor.length, 2);
    for (const item of vendor) {
      assert.equal(item.available, true);
      assert.deepEqual(
        fs.readFileSync(path.join(folder, item.copy)),
        fs.readFileSync(path.join(root, item.source)),
      );
    }
  }
});

test('only installed libvips components need vendor evidence and matching texts', async (t) => {
  const { root, put, run } = await fixture(t);
  const sharp = 'release/app/node_modules/@img/sharp-win32-synthetic';
  put(`${sharp}/README.md`, 'Synthetic version-specific license table');
  put(`${sharp}/versions.json`, '{"vips":"8.18.7"}');
  const licenses = ['libvips-8.18.7.txt', 'lgpl-3.0.txt', 'gpl-3.0.txt'];
  for (const name of licenses) put(`LICENSES/${name}`, name);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const notices = path.join(root, '.erb/generated/notices');
  const index = JSON.parse(fs.readFileSync(path.join(notices, 'index.json')));
  for (const source of licenses.map((name) => `LICENSES/${name}`)) {
    const entry = index.vendors.find((item) => item.source === source);
    const bytes = fs.readFileSync(path.join(root, source));
    assert.deepEqual(fs.readFileSync(path.join(notices, entry.copy)), bytes);
    assert.equal(entry.sha256, hash(bytes));
  }
  assert.equal(index.vendors.length, licenses.length + 2);
  assert.ok(index.vendors.every((item) => item.available));
});

test('real ASAR runtime metadata is checked with either path separator and unindexed packages are rejected', async (t) => {
  const { root, put, run } = await fixture(t);
  assert.equal(run().status, 0);
  const asar = require('@electron/asar');
  const resources = path.join(root, 'package/resources');
  fs.mkdirSync(resources, { recursive: true });
  const runtime = path.dirname(require('electron'));
  for (const [src, dest] of [
    ['LICENSE', 'LICENSE.electron.txt'],
    ['LICENSES.chromium.html', 'LICENSES.chromium.html'],
  ])
    fs.copyFileSync(path.join(runtime, src), path.join(resources, '..', dest));
  const notices = path.join(root, '.erb/generated/notices');
  fs.cpSync(notices, path.join(resources, 'THIRD_PARTY_NOTICES'), {
    recursive: true,
  });
  const index = JSON.parse(fs.readFileSync(path.join(notices, 'index.json')));
  const forkLicense = index.applicationDocuments.find(
    (doc) => doc.resourcePath === 'LICENSE',
  );
  assert.equal(forkLicense?.source, 'LICENSE');
  assert.equal(
    forkLicense.sha256,
    hash(fs.readFileSync(path.join(root, 'LICENSE'))),
  );
  for (const doc of index.applicationDocuments.filter((d) => d.source)) {
    const target = path.join(resources, doc.resourcePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, doc.source), target);
  }
  const archive = path.join(resources, 'app.asar');
  const pack = async () => {
    // The pinned ASAR writer returns its stream after end(), before all bytes flush.
    const output = await asar.createPackage(
      path.join(root, 'release/app'),
      archive,
    );
    await require('node:stream/promises').finished(output);
  };
  await pack();
  const checker = path.resolve(
    __dirname,
    '../../.erb/scripts/check-package-notices.cjs',
  );
  const windowsList = path.join(root, 'windows-list.cjs');
  fs.writeFileSync(
    windowsList,
    `const asar=require(${JSON.stringify(require.resolve('@electron/asar'))});const list=asar.listPackage;asar.listPackage=(...args)=>list(...args).map(p=>p.replaceAll('/',String.fromCharCode(92)));require(${JSON.stringify(checker)});`,
  );
  for (const entry of [checker, windowsList]) {
    const result = spawnSync(
      process.execPath,
      [entry, path.dirname(resources)],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).copiedRuntimePackagesIndexed, 3);
  }
  const packagedIndex = path.join(resources, 'THIRD_PARTY_NOTICES', 'index.json');
  const original = fs.readFileSync(packagedIndex);
  const referenced = 'absent/versions.json';
  index.packages[0].vendorNotices = [referenced];
  for (const missing of [[], [{ source: referenced, available: false }]]) {
    fs.writeFileSync(packagedIndex, JSON.stringify({
      ...index, vendors: [...index.vendors, ...missing],
    }));
    const broken = spawnSync(process.execPath, [checker, path.dirname(resources)], {
      encoding: 'utf8',
    });
    assert.notEqual(broken.status, 0);
    assert.match(broken.stderr, /Missing vendor notice/);
  }
  fs.writeFileSync(packagedIndex, original);
  put(
    'release/app/node_modules/unindexed/package.json',
    JSON.stringify({ name: 'unindexed', version: '1.0.0' }),
  );
  await pack();
  const rejected = spawnSync(
    process.execPath,
    [windowsList, path.dirname(resources)],
    { encoding: 'utf8' },
  );
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Unindexed copied runtime package/);
  put('package/LICENSE.electron.txt', 'truncated notice');
  const damaged = spawnSync(
    process.execPath,
    [checker, path.dirname(resources)],
    {
      encoding: 'utf8',
    },
  );
  assert.match(damaged.stderr, /Electron runtime notice mismatch/);
});

test('a declared license or unverified libvips README never replaces the supplier evidence', async (t) => {
  const { root, put, run } = await fixture(t);
  const name = '@img/sharp-libvips-linux-x64';
  const dir = 'release/app/node_modules/' + name;
  const pkg = { name, license: 'LGPL-3.0-or-later', version: '1.3.4' };
  put(dir + '/package.json', JSON.stringify(pkg));
  put(dir + '/README.md', '## Licensing\nLGPLv3');
  put(dir + '/versions.json', '{"vips":"unknown"}');
  const mismatch = run();
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /Recheck Linux libvips vendor notice/);
  put(dir + '/package.json', JSON.stringify({ ...pkg, version: '1.3.5' }));
  const changed = run();
  assert.equal(changed.status, 0, changed.stderr);
  const index = JSON.parse(
    fs.readFileSync(path.join(root, '.erb/generated/notices/index.json')),
  );
  assert.ok(index.unresolved.some((p) => p.name === name));
});
