// Production build/pack hook. Reads local inventories and exact notice files; no network.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const identity = require('./notice-package-identity.cjs');
const root = path.resolve(__dirname, '../..');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const relative = (directory) =>
  path.relative(root, directory).split(path.sep).join('/');

function collectNotices() {
  const output = path.join(root, '.erb/generated/notices');
  const packages = new Map();
  const add = (directory, origin, expected) => {
    const real = fs.realpathSync(directory);
    if (relative(real).startsWith('../'))
      throw new Error('Notice package is outside the repository');
    const bytes = fs.readFileSync(path.join(real, 'package.json'));
    const data = JSON.parse(bytes);
    if (
      expected &&
      (expected.version !== data.version ||
        expected.packageJsonSha256 !== hash(bytes))
    )
      throw new Error(`Bundled package changed; rebuild: ${expected.root}`);
    if (!packages.has(real))
      packages.set(real, {
        root: relative(real),
        name: data.name,
        version: data.version,
        declaredLicense: data.license ?? null,
        packageJsonSha256: hash(bytes),
        packageIdentitySha256: identity(data),
        origins: [],
      });
    const item = packages.get(real);
    if (!item.origins.includes(origin)) item.origins.push(origin);
  };
  const inventories = [
    'release/app/dist/main/bundle-licenses.json',
    'release/app/dist/renderer/bundle-licenses.json',
  ];
  const buildInputs = [];
  for (const file of inventories) {
    if (!fs.existsSync(path.join(root, file)))
      throw new Error(
        'Missing bundle license inventory. Run npm run build first.',
      );
    const bytes = fs.readFileSync(path.join(root, file));
    const inventory = JSON.parse(bytes);
    if (
      inventory.lockSha256 !==
      hash(fs.readFileSync(path.join(root, 'package-lock.json')))
    )
      throw new Error(
        'Dependency lock changed; rebuild before collecting notices.',
      );
    for (const asset of inventory.assets) {
      if (hash(fs.readFileSync(path.join(root, asset.path))) !== asset.sha256)
        throw new Error(`Bundle changed after inventory: ${asset.path}`);
    }
    buildInputs.push({
      path: file,
      sha256: hash(bytes),
      compiler: inventory.compiler,
      assets: inventory.assets,
    });
    for (const item of inventory.packages)
      add(path.join(root, item.root), `bundle:${inventory.compiler}`, item);
  }
  const embeddedVisited = new Set();
  const walkEmbedded = (directory, container) => {
    const real = fs.realpathSync(directory);
    if (embeddedVisited.has(real)) return;
    embeddedVisited.add(real);
    if (!relative(real).startsWith('../')) {
      if (
        directory !== container &&
        fs.existsSync(path.join(directory, 'package.json'))
      ) {
        const metadata = JSON.parse(
          fs.readFileSync(path.join(directory, 'package.json')),
        );
        if (metadata.name && metadata.version)
          add(directory, 'embedded-runtime-metadata');
      }
      for (const child of fs.readdirSync(directory, { withFileTypes: true })) {
        if (child.name === 'node_modules' || child.name.startsWith('.'))
          continue;
        if (child.isDirectory())
          walkEmbedded(path.join(directory, child.name), container);
      }
    }
  };
  const runtimeVisited = new Set();
  const walkRuntime = (directory) => {
    if (!fs.existsSync(directory)) return;
    for (const name of fs.readdirSync(directory).sort()) {
      if (name.startsWith('.')) continue;
      const child = path.join(directory, name);
      if (name.startsWith('@')) {
        walkRuntime(child);
        continue;
      }
      if (!fs.existsSync(path.join(child, 'package.json'))) continue;
      const real = fs.realpathSync(child);
      if (runtimeVisited.has(real)) continue;
      runtimeVisited.add(real);
      add(child, 'copied-runtime');
      walkEmbedded(child, child);
      walkRuntime(path.join(child, 'node_modules'));
    }
  };
  walkRuntime(path.join(root, 'release/app/node_modules'));
  // This directory is generated and ignored; remove stale copies from earlier builds.
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  const records = [...packages.values()].sort((a, b) =>
    `${a.name}@${a.version}:${a.root}`.localeCompare(
      `${b.name}@${b.version}:${b.root}`,
    ),
  );
  let text =
    'THIRD-PARTY NOTICES\n\nExact local notices for production bundle modules and installed copied runtime packages.\nLicense declarations and this collection are not a completed redistribution review.\nBinary vendors and unresolved items are recorded in index.json.\n\n';
  for (const item of records) {
    item.origins.sort();
    const directory = path.join(root, item.root);
    const identifier = `${item.name.replace(/[^a-zA-Z0-9_.-]/g, '_')}--${item.version}--${hash(Buffer.from(item.root)).slice(0, 12)}`;
    item.notices = [];
    text += `\n===== ${item.name}@${item.version} =====\nSource: ${item.root}\nDeclared license: ${JSON.stringify(item.declaredLicense)}\n`;
    for (const name of fs.readdirSync(directory).sort()) {
      const namedNotice = /^(licen[sc]e|copying|notice)([._-]|$)/i.test(name);
      const readme = /^readme([._-]|$)/i.test(name);
      if (!namedNotice && !readme) continue;
      const source = path.join(directory, name);
      if (!fs.statSync(source).isFile()) continue;
      if (!fs.realpathSync(source).startsWith(root + path.sep))
        throw new Error('Notice source is outside the repository');
      const bytes = fs.readFileSync(source);
      const decoded = bytes.toString('utf8');
      if (
        !namedNotice &&
        !(
          /permission is hereby granted/i.test(decoded) &&
          /the software is provided/i.test(decoded) &&
          /copyright/i.test(decoded)
        )
      )
        continue;
      const target = `packages/${identifier}/${name}`;
      fs.mkdirSync(path.dirname(path.join(output, target)), {
        recursive: true,
      });
      fs.writeFileSync(path.join(output, target), bytes);
      item.notices.push({
        source: `${item.root}/${name}`,
        copy: target,
        sha256: hash(bytes),
        bytes: bytes.length,
        basis: namedNotice ? 'notice-filename' : 'readme-with-MIT-grant-text',
      });
      text += `\n--- ${name} (exact bytes in ${target}) ---\n${bytes.toString('utf8')}\n`;
    }
    const upstream = {
      '@react-dnd/invariant@4.0.2': 'react-dnd-641fd36.txt',
      '@react-dnd/shallowequal@4.0.2': 'react-dnd-641fd36.txt',
      'react-dnd-preview@8.1.2': 'dnd-multi-backend-c9d018e.txt',
    }[`${item.name}@${item.version}`];
    if (!item.notices.length && upstream) {
      const source = `LICENSES/${upstream}`;
      const copy = `packages/${identifier}/LICENSE`;
      const bytes = fs.readFileSync(path.join(root, source));
      const digest = hash(bytes);
      const expected =
        upstream === 'react-dnd-641fd36.txt'
          ? '10c8da64ecfa3067cf9231e0ba19b8d7730e7fed3ac5eaa37ccb97c3c5e71336'
          : '4b8cb29bfb6eaab0bf73d1eb61b75fba6eeca044758168a8fd77371e200c3051';
      if (digest !== expected)
        throw Error(`Upstream notice changed: ${source}`);
      fs.mkdirSync(path.dirname(path.join(output, copy)), { recursive: true });
      fs.writeFileSync(path.join(output, copy), bytes);
      item.notices.push({
        source,
        copy,
        sha256: hash(bytes),
        bytes: bytes.length,
        basis: 'published-revision-repository-license',
      });
      text += `\n--- ${source} (exact bytes in ${copy}) ---\n${bytes.toString('utf8')}\n`;
    }
    // This exact Linux distribution ships its component notices in README.md.
    // Keep this separate from a package LICENSE and fail closed on supplier changes.
    if (!item.notices.length &&
        item.root === 'release/app/node_modules/@img/sharp-libvips-linux-x64' &&
        item.version === '1.3.4' && item.declaredLicense === 'LGPL-3.0-or-later') {
      const expected = {
        [item.root + '/README.md']: 'b4fb1a9f5909cfd58edb4177c2028ce3033cf8651aef740a554c1dc58b3c5ee3',
        [item.root + '/versions.json']: 'e2611d5d854815a8b33c8a3d2ec649511a9596ccf16844e8eae7cf81e79881c4',
        'LICENSES/libvips-8.18.7.txt': 'dc626520dcd53a22f727af3ee42c770e56c97a64fe3adb063799d8ab032fe551',
        'LICENSES/lgpl-3.0.txt': 'e3a994d82e644b03a792a930f574002658412f62407f5fee083f2555c5f23118',
        'LICENSES/gpl-3.0.txt': '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986',
      };
      for (const [source, digest] of Object.entries(expected)) {
        const file = path.join(root, source);
        if (!fs.realpathSync(file).startsWith(root + path.sep) || hash(fs.readFileSync(file)) !== digest)
          throw Error('Recheck Linux libvips vendor notice: ' + source);
      }
      item.vendorNotices = Object.keys(expected);
      item.status = 'vendor-notices-collected';
      text += 'Component notices in vendor README.md and separate license texts (see vendor section).\n';
      continue;
    }
    item.status = item.notices.length
      ? 'notice-files-collected'
      : 'missing-notice-file';
    if (!item.notices.length)
      text +=
        '\nNO NOTICE FILE COLLECTED. See unresolved list; do not infer permission from declaration.\n';
  }
  // Binary vendor notices live below the package root and require explicit collection.
  const imgRoot = path.join(root, 'release/app/node_modules/@img');
  const requiredVendors = new Set();
  if (fs.existsSync(imgRoot))
    for (const name of fs
      .readdirSync(imgRoot)
      .filter(
        (name) =>
          name.startsWith('sharp-libvips-') || name.startsWith('sharp-win32-'),
      )
      .sort()) {
      const pkg = `release/app/node_modules/@img/${name}`;
      for (const filename of ['README.md', 'versions.json'])
        requiredVendors.add(`${pkg}/${filename}`);
      const versions = JSON.parse(
        fs.readFileSync(path.join(root, pkg, 'versions.json'), 'utf8'),
      );
      if (versions.vips === '8.18.7') {
        requiredVendors.add('LICENSES/libvips-8.18.7.txt');
        requiredVendors.add('LICENSES/lgpl-3.0.txt');
        requiredVendors.add('LICENSES/gpl-3.0.txt');
      }
    }
  const vendors = [];
  for (const file of requiredVendors) {
    const bytes = fs.readFileSync(path.join(root, file));
    const target = `vendors/${hash(Buffer.from(file)).slice(0, 12)}-${path.basename(file)}`;
    fs.mkdirSync(path.dirname(path.join(output, target)), { recursive: true });
    fs.writeFileSync(path.join(output, target), bytes);
    vendors.push({
      source: file,
      available: true,
      copy: target,
      sha256: hash(bytes),
    });
    text += `\n===== Vendored material: ${file} =====\n`;
    text += bytes.toString('utf8') + '\n';
  }
  for (const item of records)
    for (const source of item.vendorNotices ?? [])
      if (!vendors.some(v => v.available && v.source === source))
        throw Error('Missing vendor notice: ' + source);
  fs.writeFileSync(path.join(output, 'THIRD_PARTY_NOTICES.txt'), text);
  fs.copyFileSync(
    path.join(root, 'docs/licenses/APP_LICENSE_STATUS.md'),
    path.join(output, 'APP_LICENSE_STATUS.md'),
  );
  const inventory = {
    formatVersion: 1,
    buildInputs,
    packages: records,
    vendors,
    unresolved: records
      .filter((item) => item.status === 'missing-notice-file')
      .map((item) => ({
        root: item.root,
        name: item.name,
        version: item.version,
        declaredLicense: item.declaredLicense,
      })),
    applicationDocuments: [
      ...[
        'LICENSE',
        'LICENSES/electron-react-boilerplate.txt',
        'LICENSES/tagcomplete-MIT.txt',
        'CREDITS.md',
      ].map((source) => ({
        resourcePath: source,
        source,
        sha256: hash(fs.readFileSync(path.join(root, source))),
      })),
      {
        resourcePath: 'THIRD_PARTY_NOTICES/APP_LICENSE_STATUS.md',
        source: 'docs/licenses/APP_LICENSE_STATUS.md',
        sha256: hash(
          fs.readFileSync(path.join(output, 'APP_LICENSE_STATUS.md')),
        ),
      },
      {
        resourcePath: 'THIRD_PARTY_NOTICES/THIRD_PARTY_NOTICES.txt',
        sha256: hash(
          fs.readFileSync(path.join(output, 'THIRD_PARTY_NOTICES.txt')),
        ),
      },
    ],
    completeRedistributionReview: false,
    limitations: [
      'Separate upstream application copyright notice not located',
      'Vendor conditions and non-Linux binaries need review',
      'Asset redistribution review remains open; bundled tag data is documented in CREDITS.md',
    ],
  };
  fs.writeFileSync(
    path.join(output, 'index.json'),
    JSON.stringify(inventory, null, 2) + '\n',
  );
  process.stdout.write(
    `Notice collection: ${records.length} packages, ${inventory.unresolved.length} unresolved notice files\n`,
  );
  return inventory;
}
// electron-builder passes a context; keep it separate from collector options.
module.exports = () => collectNotices();
if (require.main === module) collectNotices();
