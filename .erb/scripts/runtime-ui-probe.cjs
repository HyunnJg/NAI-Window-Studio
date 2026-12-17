// Invoked only by an explicitly enabled, disposable generation smoke harness.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { createRequire } = require('node:module');
const { png } = require('../../src/__tests__/fixtures/nai/png.cjs');
module.exports = async function runtimeUIProbe(contents) {
  const runtimeRequire = app.isPackaged
    ? createRequire(path.join(app.getAppPath(), 'package.json'))
    : createRequire(path.resolve(__dirname, '../../release/app/package.json'));
  const sharp = runtimeRequire('sharp');
  const sharpPNG = await sharp(png()).png().toBuffer();
  const metadata = await sharp(sharpPNG).metadata();
  assert.equal(metadata.width, 2);
  assert.equal(metadata.height, 1);
  const consoleDetails = new Promise((resolve) => {
    const listener = (details) => {
      if (details.message !== 'synthetic-runtime-console-probe') return;
      contents.removeListener('console-message', listener);
      resolve(details.level);
    };
    contents.on('console-message', listener);
  });
  await contents.executeJavaScript(
    "console.warn('synthetic-runtime-console-probe')",
  );
  assert.equal(await consoleDetails, 'warning');
  assert.equal(await contents.executeJavaScript("'ipcRenderer' in window.electron"), false);
  const hits = await contents.executeJavaScript("window.electron.searchTags('smile')");
  assert.ok(hits.some(hit => hit.word === 'smile'));
  fs.writeFileSync(process.env.SDSTUDIO_RUNTIME_REPORT, JSON.stringify({
    electron: process.versions.electron,
    node: process.versions.node,
    tagSearch: true,
    sharpPNG: true,
    sharp: sharp.versions.sharp,
    libvips: sharp.versions.vips,
    consoleDetails: true,
    isPackaged: app.isPackaged,
  }));
};
