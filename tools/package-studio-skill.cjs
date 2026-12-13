const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('jszip');

const root = path.resolve(__dirname, '..');
const filename = path.join(root, 'docs/downloads/nai-window-studio-skill.zip');
const name = 'nai-window-studio';
const source = './plugins/' + name;
const catalog = 'nai-studio-tools';
const manifest = {
  name,
  version: '1.0.0',
  author: { name: 'HyunnJg' },
  license: 'MIT',
  repository: 'https://github.com/HyunnJg/NAI-Window-Studio',
  description:
    'Review six-shot queues, plan wildcard expressions and find missing character images in NAI Window Studio using your local workspace.',
};
const metadata = {
  '.agents/plugins/marketplace.json': {
    name: catalog,
    plugins: [
      {
        name,
        source: { source: 'local', path: source },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
        category: 'Productivity',
      },
    ],
  },
  '.claude-plugin/marketplace.json': {
    name: catalog,
    owner: manifest.author,
    description: manifest.description,
    plugins: [{ name, source, description: manifest.description }],
  },
  [`plugins/${name}/plugin.json`]: {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
    ...manifest,
    extensions: {
      'com.openai': {
        interface: {
          displayName: 'NAI Window Studio',
          shortDescription: 'Review expression queues and find missing shots',
          composerIcon: './assets/icon.png',
          logo: './assets/icon.png',
        },
      },
    },
  },
  [`plugins/${name}/.claude-plugin/plugin.json`]: manifest,
};

// Only distribute the skill, its documentation and static plugin metadata.
// In particular, never copy local marketplace caches or MCP configuration.
async function buildSkillPackage() {
  const zip = new JSZip();
  function add(entry, content) {
    zip.file(entry, content, {
      date: new Date('2000-01-01T00:00:00Z'),
      createFolders: false,
    });
  }
  for (const [entry, data] of Object.entries(metadata)) {
    add(entry, JSON.stringify(data, null, 2) + '\n');
  }
  const plugin = 'plugins/' + name;
  const read = (file) =>
    fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
  add('README.md', read('docs/STUDIO_SKILL.md'));
  add(plugin + '/LICENSE', read('LICENSE'));
  add(
    plugin + '/assets/icon.png',
    fs.readFileSync(path.join(root, 'assets/icons/128x128.png')),
  );
  for (const file of [
    'SKILL.md',
    'references/examples.md',
    'agents/openai.yaml',
  ]) {
    const entry = 'skills/' + name + '/' + file;
    add(plugin + '/' + entry, read(entry));
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
}

if (require.main === module) {
  buildSkillPackage().then((bytes) => {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, bytes);
    console.log(filename);
  });
}
module.exports = { buildSkillPackage, filename };
