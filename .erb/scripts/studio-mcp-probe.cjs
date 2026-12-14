const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');

module.exports = async function verifyStudioMcp({ evaluate, click, until, checks, holdNetworkStatus }) {
  const linux = process.platform === 'linux';
  const saved = await evaluate(`window.electron.naiAuth.setToken('synthetic-never-a-real-token', ${linux})`);
  assert.ok(saved.ok, saved.code);
  if (linux) {
    assert.equal(saved.status.storage, 'encrypted');
    assert.ok((await evaluate('window.electron.naiAuth.check()')).status.locallyReadable);
  }
  await click('[data-testid=open-api-settings]');
  await until(() => evaluate("!!document.querySelector('[data-testid=mcp-toggle]:enabled')"));
  await evaluate("document.querySelector('[data-testid=mcp-toggle]').closest('details').open=true");
  await click('[data-testid=mcp-toggle]');
  await until(() => evaluate("!!document.querySelector('[aria-label=\"MCP 설정 JSON\"]')"));
  const config = JSON.parse(await evaluate("document.querySelector('[aria-label=\"MCP 설정 JSON\"]').value")).mcpServers['nai-window-studio'];
  const inspect = async () => {
    await click('[data-testid=mcp-check]');
    await until(() => evaluate("!!document.querySelector('[data-testid=mcp-check-result]') && !document.querySelector('[data-testid=mcp-check]').disabled"));
    return evaluate("document.querySelector('[data-testid=mcp-check-result]').textContent");
  };
  const reviewLanguage = process.env.SDSTUDIO_SKILL_LANGUAGE;
  if (reviewLanguage) {
    assert.ok(['ko', 'en', 'ja'].includes(reviewLanguage));
    await click('[data-testid=nai-auth-dialog] header button');
    // A new profile uses Korean before persisting a language preference.
    if (await evaluate('document.documentElement.lang') !== reviewLanguage)
      await require('./language-probe.cjs')({ evaluate, click, until }).change(reviewLanguage);
  } else {
    await checkConnectionSettings({ inspect, evaluate, click, until });
  }
  const helper = spawn(config.command, config.args, { env: { ...process.env, ...config.env }, windowsHide: true });
  const lines = createInterface({ input: helper.stdout });
  let sequence = 0;
  async function rpc(method, params = {}) {
    const id = ++sequence;
    const received = once(lines, 'line');
    helper.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, id, params }) + '\n');
    const msg = JSON.parse((await received)[0]);
    assert.equal(msg.id, id);
    assert.ok(msg.result);
    return msg.result;
  }
  const calls = [];
  async function call(name, args = {}, expectError = false) {
    calls.push(name);
    const result = await rpc('tools/call', { name, arguments: args });
    const text = result.content[0].text;
    assert.equal(result.isError, expectError, text);
    return JSON.parse(text);
  }
  try {
    const hello = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name:'installer-probe',version:'1'} });
    assert.equal(hello.protocolVersion, '2025-11-25');
    helper.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    assert.equal((await rpc('tools/list')).tools.length, 4);
    const workspace = await call('workspace_status');
    const { projectId, revision } = workspace;
    const sceneIds = workspace.scenes.map(scene => scene.id);
    assert.deepEqual(workspace.scenes.map(scene => scene.name), ['기쁨', '슬픔', '당황']);
    if (!reviewLanguage) {
      await call('prepare_shots', { projectId, revision: 'stale', sceneIds, repeats: 2 }, true);
      await click('[data-testid=open-vibe-editor]');
      await until(() => evaluate("!!document.querySelector('[data-testid=recipe-assistant][open]')"));
      await call('prepare_shots', { projectId, revision, sceneIds, repeats: 2 }, true);
      assert.equal(await evaluate("!!document.querySelector('[data-testid=queue-confirm]')"), false);
      assert.equal(await evaluate("document.querySelector('[data-testid=cut-instruction]').matches(':enabled')"), true);
      await click('[data-testid=recipe-assistant] header button');
      await until(() => evaluate("!document.querySelector('[data-testid=recipe-assistant]')"));
    }
    const plan = await call('prepare_shots', { projectId, revision, sceneIds, repeats: 2 });
    assert.equal('ticket' in plan, false);
    assert.ok(plan.items.every(item => !('seed' in item) && !('settings' in item)));
    const args = { projectId, queueId: plan.queueId };
    assert.equal(plan.total, 6);
    assert.deepEqual(plan.items.map(i => i.sceneName), ['기쁨', '슬픔', '당황', '기쁨', '슬픔', '당황']);
    await until(() => evaluate("document.querySelectorAll('[data-testid=queue-confirm] li').length === 6"));
    const progress = () => evaluate("document.querySelector('[data-testid=live-queue-progress]').textContent");
    assert.doesNotMatch(await progress(), /AI 요청|AI request|AIリクエスト/);
    if (reviewLanguage) {
      assert.equal(await evaluate('document.documentElement.lang'), reviewLanguage);
      assert.equal(plan.remainingShots, 6);
      assert.deepEqual(plan.items.map(i => i.repeat), [1, 1, 1, 2, 2, 2]);
      const rows = await evaluate("[...document.querySelectorAll('[data-testid=queue-confirm] li')].map(li => li.textContent)");
      rows.forEach((row, i) => assert.ok(row.includes(plan.items[i].sceneName), row));
      assert.deepEqual(calls, ['workspace_status', 'prepare_shots']);
      checks.push(reviewLanguage + ' review only: ' + calls.join(' -> ') + ', ' +
        plan.items.map(i => i.sceneName).join(', ') + ', start_shots: 0');
      // Only dismiss the fixture after observing the untouched review and allowance.
      await click('[data-testid=queue-confirm] > [data-testid=send-live-queue] ~ button:last-of-type');
      await until(() => evaluate("!document.querySelector('[data-testid=queue-confirm]')"));
      return;
    }
    await call('start_shots', args);
    await until(async () => (await progress()).includes('AI 요청'));
    await call('start_shots', args, true);
    // A status read spanning the first PNG save is correctly rejected as a stale revision.
    // Wait for the renderer to observe that save before asserting the MCP snapshot.
    await until(async () => (await progress()).startsWith('1 / 6'));
    await until(async () => (await call('workspace_status')).queue?.items.some(i => i.status === 'done'));
    assert.deepEqual(await call('stop_shots', args), { stopRequested: true, queueId: plan.queueId, remainingShots: 0 });
    await until(async () => {
      const queue = (await call('workspace_status')).queue;
      return queue?.stopped && !queue.running;
    });
    const stopped = (await call('workspace_status')).queue;
    const done = stopped.items.filter(i => i.status === 'done');
    assert.equal(done.length, 1);
    await evaluate("document.querySelector('.connected-history-heading').parentElement.open=true");
    await until(() => evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.startsWith('목록에서 선별') && !b.disabled)"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('목록에서 선별')).click()");
    const imageId = done[0].imageId;
    await click('[data-image-id="' + imageId + '"]');
    await until(async () => (await call('workspace_status')).picked.some(i => i.id === imageId && i.sceneId === sceneIds[0]));
    // Hold the same busy state used for saving network settings and preparing a restart.
    const releaseStatus = holdNetworkStatus();
    try {
      await click('[data-testid=open-api-settings]');
      await until(() => evaluate("!!document.querySelector('[data-testid=mcp-check]') && !!document.querySelector('[data-testid=settings-api]:disabled')"));
      assert.equal(await evaluate("document.querySelectorAll('[data-testid=mcp-toggle]:disabled,[data-testid=mcp-check]:disabled').length"), 2);
    } finally { releaseStatus(); }
    await until(() => evaluate("document.querySelectorAll('[data-testid=mcp-toggle]:enabled,[data-testid=mcp-check]:enabled').length === 2"));
    await evaluate("document.querySelector('[data-testid=mcp-toggle]').closest('details').open=true");
    const lastActivity = () => evaluate("document.querySelector('[data-testid=mcp-activity]').textContent");
    const last = await lastActivity();
    assert.match(last, /마지막 외부 요청/);
    assert.match(await inspect(), /작업실 응답 정상/);
    assert.equal(await lastActivity(), last);
    assert.match(await evaluate("document.querySelector('[data-testid=mcp-allowance]').textContent"), /0장/);
    await click('[data-testid=mcp-toggle]');
    await until(() => evaluate("document.querySelector('[data-testid=mcp-toggle]').getAttribute('aria-pressed') === 'false'"));
    assert.equal(await evaluate("!!document.querySelector('[data-testid=mcp-activity],[data-testid=mcp-check-result]')"), false);
    await call('workspace_status', {}, true);
    await click('[data-testid=nai-auth-dialog] header button');
    checks.push('local check in three languages keeps client activity and allowance separate; installed stdio helper prepares six reviewed requests, starts once, stops after one saved PNG, reads the UI pick and disconnects');
    if (linux) {
      await require('./installed-workspace-export-probe.cjs')({ evaluate, projectId, imageId });
      checks.push('encrypted credential, backup restoration, selected cut and decoded PNG/WebP exports verified');
    }
  } finally { lines.close(); helper.stdin.end(); helper.kill(); }
};

async function checkConnectionSettings({ inspect, evaluate, click, until }) {
  assert.match(await inspect(), /작업실 응답 정상/);
  for (const [lang, result, hint] of [
    ['en', 'Workspace responded', 'No client requests'],
    ['ja', '作業室が応答しました', '外部リクエストはまだありません'],
    ['ko', '작업실 응답 정상', '아직 외부 요청이 없습니다'],
  ]) {
    await evaluate(`(() => {
      const select = document.getElementById('workspace-language');
      select.value = '${lang}';
      select.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await until(() => evaluate(`document.documentElement.lang === '${lang}' &&
      !!document.querySelector('#workspace-language:enabled')`));
    const info = await evaluate(`['mcp-check-result','mcp-activity','mcp-allowance']
      .map(id=>document.querySelector('[data-testid='+id+']').textContent)`);
    assert.ok(info[0].includes(result) && info[1].includes(hint) && info[2].includes('6'), lang);
  }
  // Exercise both copy outcomes without altering the user's Windows clipboard.
  await evaluate("void Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:async text=>{window.__mcpCopy=text;}}})");
  await click('[data-testid=mcp-copy]');
  assert.ok(await evaluate("window.__mcpCopy === document.querySelector('[aria-label=\"MCP 설정 JSON\"]').value"));
  await evaluate("navigator.clipboard.writeText=async()=>{throw Error('Unavailable')};true");
  await click('[data-testid=mcp-copy]');
  await until(() => evaluate("document.querySelector('[data-testid=nai-auth-dialog]').textContent.includes('Ctrl+C')"));
  await evaluate("delete navigator.clipboard; delete window.__mcpCopy");
  await click('[data-testid=nai-auth-dialog] header button');
}
