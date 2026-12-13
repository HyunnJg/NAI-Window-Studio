const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const JSZip = require('jszip');
const {
  buildSkillPackage,
  filename,
} = require('../../tools/package-studio-skill.cjs');

const plugin = 'plugins/nai-window-studio';
const skill = plugin + '/skills/nai-window-studio';
const codex = '.agents/plugins/marketplace.json';
const claude = '.claude-plugin/marketplace.json';

test('downloadable skill ZIP matches sources and contains only the allowed files', async () => {
  const bytes = fs.readFileSync(filename);
  assert.ok(
    bytes.equals(await buildSkillPackage()),
    'Refresh the download with npm run package:skill',
  );
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  assert.deepEqual(
    Object.keys(zip.files).sort(),
    [
      'README.md',
      codex,
      claude,
      plugin + '/plugin.json',
      plugin + '/.claude-plugin/plugin.json',
      plugin + '/LICENSE',
      plugin + '/assets/icon.png',
      skill + '/SKILL.md',
      skill + '/references/examples.md',
      skill + '/agents/openai.yaml',
    ].sort(),
  );
  const source = fs
    .readFileSync(
      path.resolve(__dirname, '../../skills/nai-window-studio/SKILL.md'),
      'utf8',
    )
    .replaceAll('\r\n', '\n');
  assert.equal(await zip.file(skill + '/SKILL.md').async('text'), source);
  assert.match(source, /^---\nname: nai-window-studio\ndescription: .+\n---\n/);
  assert.ok(source.includes('references/examples.md'));
});

test('catalogs resolve to the same plugin, icon and localized examples', async () => {
  const zip = await JSZip.loadAsync(fs.readFileSync(filename));
  const json = async (file) => JSON.parse(await zip.file(file).async('text'));
  const a = await json(codex);
  const b = await json(claude);
  assert.equal(a.name, 'nai-studio-tools');
  assert.equal(a.name, b.name);
  assert.deepEqual(a.plugins[0].source, {
    source: 'local',
    path: './' + plugin,
  });
  assert.equal(b.plugins[0].source, './' + plugin);
  const portable = await json(plugin + '/plugin.json');
  const native = await json(plugin + '/.claude-plugin/plugin.json');
  for (const entry of [a.plugins[0], b.plugins[0], portable, native])
    assert.equal(entry.name, 'nai-window-studio');
  assert.equal(portable.version, native.version);
  const ui = portable.extensions['com.openai'].interface;
  for (const icon of [ui.composerIcon, ui.logo])
    assert.ok(zip.file(path.posix.join(plugin, icon)));
  const examples = await zip
    .file(skill + '/references/examples.md')
    .async('text');
  const prompts = examples.split('\n').filter((line) => line.startsWith('> '));
  assert.equal(prompts.length, 3);
  for (const prompt of prompts) assert.match(prompt, /기쁨.*슬픔.*당황/);
  const readme = fs.readFileSync(
    path.resolve(__dirname, '../../README.md'),
    'utf8',
  );
  for (const url of [
    'docs/downloads/nai-window-studio-skill.zip?raw=1',
    'docs/STUDIO_SKILL.md',
    'skills/nai-window-studio/SKILL.md?raw=1',
    'skills/nai-window-studio/references/examples.md',
  ]) {
    assert.ok(readme.includes('](' + url + ')'), url);
    assert.ok(
      fs.existsSync(path.resolve(__dirname, '../..', url.split('?')[0])),
    );
  }
});
