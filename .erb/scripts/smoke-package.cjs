const { build } = require('../../package.json');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');
if (!process.argv[2])
  throw Error(
    'Usage: npm run smoke:package -- /absolute/linux-unpacked [real|auth|projects|worker|crash|unresponsive|generation|generation-shot-preview|generation-mask-assist|generation-empty|generation-queue|generation-errors|generation-characters|generation-reference|generation-img2img|generation-trash]',
  );
const directory = fs.realpathSync(process.argv[2]);
const resilience = ['worker', 'crash', 'unresponsive'].includes(process.argv[3])
  ? process.argv[3]
  : '';
const generationTrashMode = process.argv[3] === 'generation-trash';
const generationReferenceMode = process.argv[3] === 'generation-reference';
const generationCharacterMode = process.argv[3] === 'generation-characters';
const generationCases = new Map([
  ['generation-inpaint', { phase: 'inpaint', requests: 2, checks: 4 }],
  ['generation-release-flow', { phase: 'release-flow', requests: 2, checks: 3 }],
  ['generation-release-reopen', { phase: 'release-reopen', requests: 0, checks: 3 }],
  ['generation-recipe', { phase: 'recipe', requests: 2, checks: 29 }],
  ['generation-recipe-reopen', { phase: 'recipe-reopen', requests: 0, checks: 8 }],
  ...['ko', 'en', 'ja'].map(language => [
    'generation-skill-' + language, { phase: 'mcp', requests: 0, checks: 3, language },
  ]),
  ['generation-mask-assist', { phase: 'mask-assist', requests: 0, checks: 3 }],
  ['generation-shot-preview', { phase: 'shot-preview', requests: 0, checks: 3 }],
  ['generation-mcp', { phase: 'mcp', requests: 1, checks: process.platform === 'linux' ? 4 : 3 }],
  ['generation-wildcard', { phase: 'wildcard', requests: 2, checks: 4 }],
  ['generation-card-batch', { phase: 'card-batch', requests: 4, checks: 4 }],
  ['generation', { phase: 'create', requests: 3, checks: 37 }],
  ['generation-empty', { phase: 'empty', requests: 3, checks: 5 }],
  ['generation-queue', { phase: 'queue', requests: 13, checks: 13 }],
  ['generation-errors', { phase: 'queue-errors', requests: 4, checks: 9 }],
  ['generation-characters', { phase: 'characters', requests: 3, checks: 10 }],
  ['generation-img2img', { phase: 'img2img', requests: 2, checks: 8 }],
  ['generation-reference', { phase: 'reference', requests: 3, checks: 10 }],
  ['generation-trash', { phase: 'trash', requests: 2, checks: 20 }],
]);
const generationCase = generationCases.get(process.argv[3]);
const generationMode = !!generationCase;
const projectMode = process.argv[3] === 'projects';
const authMode = process.argv[3] === 'auth';
const mock = generationMode || authMode || process.argv[3] === 'real' ? '0' : '1';
const headless = process.env.SDSTUDIO_SMOKE_HEADLESS === '1';
const windowsGeneration = process.platform === 'win32' && generationMode;
if (!windowsGeneration && (process.platform !== 'linux' || (!headless && !process.env.DISPLAY)))
  throw Error('Requires a Linux display/headless session or a Windows generation scenario');
const archive = path.join(directory, 'resources/app.asar');
const crypto = require('node:crypto');
const archiveHash = () =>
  crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
const beforeHash = archiveHash();
const harness = path.join(
  __dirname,
  generationMode ? 'generation-ui-harness.cjs' : 'smoke-harness.cjs',
);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdstudio-packaged-smoke-'));
const original = path.join(root, 'original');
fs.mkdirSync(original);
const report = path.join(root, 'report.json');
const childEnv = {
  ...process.env,
  XDG_CONFIG_HOME: original,
  ...(windowsGeneration ? { SDSTUDIO_SMOKE_APP_DATA: original } : {}),
  SDSTUDIO_USER_DATA_DIR: path.join(root, 'isolated'),
  SDSTUDIO_MOCK_BACKEND: mock,
  SDSTUDIO_OFFLINE: authMode || (generationMode && !['shot-preview','mask-assist'].includes(generationCase.phase)) ? '0' : '1',
  SDSTUDIO_SMOKE_REPORT: report,
  SDSTUDIO_SMOKE_WORKSPACE: mock,
  SDSTUDIO_SMOKE_SKIP_SINGLETON: '1',
  SDSTUDIO_SMOKE_AUTH_UI: authMode ? '1' : '0',
  SDSTUDIO_SMOKE_PROJECTS: projectMode ? '1' : '0',
  SDSTUDIO_PROJECT_UI_PHASE: 'create',
  SDSTUDIO_TRASH_SMOKE: generationTrashMode ? '1' : '0',
  SDSTUDIO_REFERENCE_SMOKE: generationReferenceMode ? '1' : '0',
  SDSTUDIO_CHARACTER_SMOKE: generationCharacterMode ? '1' : '0',
  SDSTUDIO_SKILL_LANGUAGE: generationCase?.language ?? '',
  SDSTUDIO_GENERATION_PHASE: generationCase?.phase ?? 'create',
  SDSTUDIO_SMOKE_RESILIENCE: resilience,
};
const phase = generationCase?.phase;
const vibe = phase === 'recipe' || phase === 'recipe-reopen';
if (vibe || phase === 'release-flow' || phase === 'release-reopen') {
  const fixture = vibe ? process.env.SDSTUDIO_VIBE_PROFILE : process.env.SDSTUDIO_FLOW_PROFILE;
  const prefix = vibe ? 'studio-vibe-' : 'studio-flow-';
  if (!fixture || !path.isAbsolute(fixture) || !path.basename(fixture).startsWith(prefix))
    throw Error('Expected an isolated verification profile');
  if (phase === 'recipe' || phase === 'release-flow') fs.mkdirSync(fixture);
  else if (!fs.statSync(fixture).isDirectory()) throw Error('Missing profile to reopen');
  childEnv.SDSTUDIO_USER_DATA_DIR = fixture;
}
if (authMode) delete childEnv.SDSTUDIO_USER_DATA_DIR;
const child = spawn(
  path.join(directory, (windowsGeneration ? build.win.executableName + '.exe' : build.executableName)),
  [
    '--inspect-brk=127.0.0.1:0',
    ...(!windowsGeneration ? [`--ozone-platform=${headless ? 'headless' : 'x11'}`] : []),
    ...(process.env.SDSTUDIO_SMOKE_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
    '--disable-gpu',
    ...(authMode ? ['--password-store=basic'] : []),
  ],
  { env: childEnv, stdio: ['ignore', 'inherit', 'pipe'] },
);
// The inspector is bound to loopback on an ephemeral port; only the test harness
// is injected before entry. Package files and app.isPackaged stay unchanged.
let attached = false;
let socket;
let currentId = 0;
const requests = new Map();
let setupInfo;
let inspectorLog = '';
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++currentId;
    requests.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
child.stderr.on('data', (chunk) => {
  process.stderr.write(chunk);
  inspectorLog = (inspectorLog + String(chunk)).slice(-8192);
  const m = inspectorLog.match(/(ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/);
  if (!m || attached) return;
  attached = true;
  socket = new WebSocket(m[1]);
  socket.on('error', (error) => {
    process.stderr.write(String(error));
    child.kill('SIGTERM');
    process.exitCode = 1;
  });
  socket.on('message', async (raw) => {
    const message = JSON.parse(raw);
    if (message.id) {
      const pending = requests.get(message.id);
      requests.delete(message.id);
      if (message.error) pending?.reject(message.error);
      else pending?.resolve(message.result);
      return;
    }
    if (message.method === 'Debugger.paused') {
      try {
        const expression = `(()=>{const {app}=require('electron');require(${JSON.stringify(harness)});return {isPackaged:app.isPackaged,resourcesPath:process.resourcesPath,appPath:app.getAppPath()};})()`;
        const result = await send('Debugger.evaluateOnCallFrame', {
          callFrameId: message.params.callFrames[0].callFrameId,
          expression,
          returnByValue: true,
        });
        if (result.exceptionDetails)
          throw Error(JSON.stringify(result.exceptionDetails));
        setupInfo = result.result.value;
        process.stdout.write(
          'Packaged harness: ' + JSON.stringify(setupInfo) + '\n',
        );
        await send('Debugger.resume');
        socket.close();
      } catch (error) {
        process.stderr.write(
          'Inspector setup failed: ' + JSON.stringify(error) + '\n',
        );
        child.kill('SIGTERM');
        process.exitCode = 1;
      }
    }
  });
  socket.on('open', async () => {
    try {
      await send('Runtime.enable');
      await send('Debugger.enable');
      await send('Runtime.runIfWaitingForDebugger');
    } catch (error) {
      process.stderr.write(String(error));
      child.kill('SIGTERM');
      process.exitCode = 1;
    }
  });
});
const timer = setTimeout(() => {
  child.kill('SIGTERM');
  process.exitCode = 1;
}, phase === 'recipe' ? 90000 : 45000);
child.on('error', (error) => {
  clearTimeout(timer);
  process.stderr.write(String(error));
  process.exitCode = 1;
});
child.on('exit', (code) => {
  clearTimeout(timer);
  socket?.close();
  if (code !== 0 || !fs.existsSync(report)) {
    process.exitCode = 1;
    return;
  }
  const data = JSON.parse(fs.readFileSync(report));
  const forkDirectory = path.join(original, 'SDStudio-HyunnJg');
  const profileIsolated = authMode
    ? JSON.stringify(fs.readdirSync(original)) ===
        JSON.stringify(['SDStudio-HyunnJg']) &&
      data.authUI?.profile === forkDirectory
    : fs.readdirSync(original).length === 0;
  data.packageContext = {
    isPackaged: setupInfo?.isPackaged,
    archiveUnchanged: archiveHash() === beforeHash,
    profileIsolated,
    inspectorInjectedHarness: true,
  };
  fs.writeFileSync(report, JSON.stringify(data, null, 2));
  if (generationMode && data.checks?.length !== generationCase.checks) {
    process.stderr.write(
      `Packaged ${generationCase.phase}: expected ${generationCase.checks} checks, got ${data.checks?.length ?? 0}\n`,
    );
  }
  if (
    data.error ||
    !data.ready ||
    (mock === '1' &&
      !(resilience
        ? data.resilience
        : projectMode
          ? data.projectUI
          : data.workspace)) ||
    (mock === '0' &&
      !authMode &&
      !generationMode &&
      data.blockedOperations?.length !== 5) ||
    (authMode && !data.authUI) ||
    (generationMode &&
      (!data.nativeQuitObserved ||
        data.loopbackRequests !== generationCase.requests ||
        data.checks?.length !== generationCase.checks)) ||
    !setupInfo?.isPackaged ||
    !data.packageContext.archiveUnchanged ||
    data.externalRequests.length ||
    data.rendererErrors.length ||
    !profileIsolated
  )
    process.exitCode = 1;
  if (process.env.SDSTUDIO_PACKAGE_REPORT)
    fs.copyFileSync(report, process.env.SDSTUDIO_PACKAGE_REPORT);
  process.stdout.write('Packaged smoke report: ' + report + '\n');
});
