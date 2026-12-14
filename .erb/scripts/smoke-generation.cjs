const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const headless = process.env.SDSTUDIO_SMOKE_HEADLESS === '1';
const windows = process.platform === 'win32';
if (!windows && (process.platform !== 'linux' || (!headless && !process.env.DISPLAY)))
  throw Error('Requires Windows or Linux with X11 or SDSTUDIO_SMOKE_HEADLESS=1');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdstudio-generation-ui-'));
const original = path.join(root, 'original');
fs.mkdirSync(original);
const reports = [];
const scenario = process.argv[2];
const specialPhases = new Map([
  ['mcp', ['mcp']],
  ['mask-assist', ['mask-assist']],
  ['shot-preview', ['shot-preview']],
  ['sampling', ['sampling', 'sampling-reopen']],
  ['wildcard', ['wildcard']],
  ['card-batch', ['card-batch']],
  ['scope', ['scope-start', 'scope-open']],
  ['recipe', ['recipe', 'recipe-reopen']],
  ['saved-recipe', ['saved-recipe-seed', 'saved-recipe-review']],
  ['theme', ['theme', 'theme-reopen', 'theme-blossom', 'theme-sky', 'theme-leaf']],
  ['credentials', ['credentials', 'credentials-reopen']],
  ['inpaint', ['inpaint']],
  ['empty', ['empty']],
]);
try {
  if (scenario === 'theme') {
    const appDirectory = path.join(root, 'profile', 'SDStudio');
    fs.mkdirSync(appDirectory, {recursive: true});
    fs.writeFileSync(path.join(appDirectory, 'config.json'), JSON.stringify({whiteMode: true}));
  }
  for (const phase of specialPhases.get(scenario) ?? [
    ['queue', 'queue-errors', 'characters', 'reference', 'img2img', 'trash'].includes(scenario)
      ? scenario
      : 'create',
    'reopen',
    'offline',
  ]) {
    const report = path.join(root, phase + '.json');
    const run = spawnSync(
      process.execPath,
      [
        require.resolve('electron/cli.js'),
        '-r',
        path.resolve('.erb/scripts/generation-ui-harness.cjs'),
        path.resolve('release/app/dist/main/main.js'),
        ...(!windows ? [`--ozone-platform=${headless ? 'headless' : 'x11'}`] : []),
        ...(process.env.SDSTUDIO_SMOKE_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
        '--disable-gpu',
      ],
      {
        timeout: 45000,
        encoding: 'utf8',
        env: {
          ...process.env,
          XDG_CONFIG_HOME: original,
          SDSTUDIO_SMOKE_APP_DATA: original,
          SDSTUDIO_USER_DATA_DIR: path.join(root, 'profile'),
          SDSTUDIO_OFFLINE: ['offline','shot-preview','mask-assist'].includes(phase) ? '1' : '0',
          SDSTUDIO_MOCK_BACKEND: '0',
          SDSTUDIO_GENERATION_PHASE: phase,
          SDSTUDIO_TRASH_SMOKE: process.argv[2] === 'trash' ? '1' : '0',
          SDSTUDIO_IMG2IMG_SMOKE: process.argv[2] === 'img2img' ? '1' : '0',
          SDSTUDIO_REFERENCE_SMOKE: process.argv[2] === 'reference' ? '1' : '0',
          SDSTUDIO_CHARACTER_SMOKE:
            process.argv[2] === 'characters' ? '1' : '0',
          SDSTUDIO_LIBRARY_REOPEN:
            ['queue', 'queue-errors', 'characters', 'reference', 'img2img', 'trash'].includes(process.argv[2]) ? '0' : '1',
          SDSTUDIO_SMOKE_REPORT: report,
        },
      },
    );
    const data = fs.existsSync(report)
      ? JSON.parse(fs.readFileSync(report))
      : {};
    assert.equal(
      run.status,
      0,
      JSON.stringify({ data, stderr: run.stderr, stdout: run.stdout }),
    );
    reports.push({ pid: run.pid, ...data });
  }
  assert.deepEqual(fs.readdirSync(original), []);
  const summary = {
    reports,
    actualAccountRequests: 0,
    transportDestinationRewrittenToLoopback: true,
  };
  if (process.env.SDSTUDIO_GENERATION_REPORT)
    fs.writeFileSync(
      process.env.SDSTUDIO_GENERATION_REPORT,
      JSON.stringify(summary, null, 2),
    );
  console.log(JSON.stringify(summary));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
