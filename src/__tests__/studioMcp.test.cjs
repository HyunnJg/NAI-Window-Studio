const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { clearStudioMcpSession, registerStudioMcp } = require('../main/studioMcp');

function request({ pipe, secret }, name, args = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipe);
    let data = '';
    socket.setTimeout(3000, () => socket.destroy(Error('Timed out')));
    socket.setEncoding('utf8');
    socket.on('error', reject);
    socket.on('connect', () => socket.write(JSON.stringify({ secret, name, args }) + '\n'));
    socket.on('data', chunk => { data += chunk; });
    socket.on('close', () => {
      if (!data) { reject(Error('Disconnected')); return; }
      try { resolve(JSON.parse(data)); } catch (error) { reject(error); }
    });
  });
}

test('MCP only starts a reviewed queue once, within the session allowance, until its window navigates', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-mcp-'));
  const descriptor = path.join(dir, 'studio-mcp-session.json');
  fs.writeFileSync(descriptor, 'stale');
  clearStudioMcpSession(dir);
  assert.ok(!fs.existsSync(descriptor));

  const handlers = new Map();
  const sender = new EventEmitter();
  const event = { sender };
  const window = { webContents: sender, isDestroyed: () => false };
  const forwarded = [];
  const activity = [];
  sender.send = (channel, payload) => {
    if (channel === 'studio-mcp-activity') { activity.push(payload); return; }
    const { id, name, args } = payload;
    assert.equal(channel, 'studio-mcp-command');
    forwarded.push(name);
    const reply = name === 'prepare_shots' ? { ...args, total: 3 } : { accepted: true };
    handlers.get('studio-mcp-reply')(event, id, reply);
  };
  const close = registerStudioMcp({ handle: (key, handler) => handlers.set(key, handler) },
    dir, 'helper', () => window, candidate => candidate === event,
    process.platform === 'darwin' ? () => path.join(dir, 'test.sock') : undefined);
  t.after(() => {
    close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const settings = handlers.get('studio-mcp-settings');
  await assert.rejects(settings({}, true));
  await settings(event, true);
  const session = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
  if (process.platform === 'linux') {
    assert.equal(fs.statSync(path.dirname(session.pipe)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(session.pipe).mode & 0o777, 0o600);
    assert.ok(Buffer.byteLength(session.pipe) <= 107);
  }
  await assert.rejects(request({ ...session, secret: 'invalid' }, 'workspace_status'));
  assert.deepEqual(forwarded, []);
  assert.deepEqual(activity, []);
  assert.equal((await settings(event)).lastRequestAt, undefined);
  for (const [index, id] of ['first', 'second', 'third'].entries()) {
    const args = { projectId: 'project-a', queueId: id };
    await request(session, 'prepare_shots', args);
    assert.ok((await request(session, 'start_shots', { ...args, projectId: 'other' })).error);
    const replies = await Promise.all([request(session, 'start_shots', args), request(session, 'start_shots', args)]);
    const successes = replies.filter(reply => reply.accepted);
    assert.equal(successes.length, index < 2 ? 1 : 0);
    if (successes.length) assert.equal(successes[0].remainingShots, 3 * (1 - index));
  }
  assert.equal(forwarded.filter(name => name === 'start_shots').length, 2);
  assert.equal(activity.at(-1).remainingShots, 0);
  assert.equal((await settings(event)).lastRequestAt, activity.at(-1).lastRequestAt);
  sender.emit('did-start-navigation');
  assert.equal((await settings(event)).enabled, false);
  assert.ok(!fs.existsSync(descriptor));
  if (process.platform === 'linux') {
    assert.ok(!fs.existsSync(session.pipe));
    // A process that exits without closing its server leaves a filesystem socket behind.
    const folder = path.dirname(session.pipe);
    fs.mkdirSync(folder, { mode: 0o700 });
    require('node:child_process').execFileSync(process.execPath, ['-e',
      "require('node:net').createServer().listen(process.argv[1], () => process.exit(0))", session.pipe]);
    assert.ok(fs.lstatSync(session.pipe).isSocket());
    clearStudioMcpSession(dir);
    assert.ok(!fs.existsSync(folder));
  }
  await assert.rejects(request(session, 'workspace_status'));
  await settings(event, true);
  const reopened = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
  assert.notEqual(reopened.secret, session.secret);
  assert.equal((await settings(event)).lastRequestAt, undefined);
  assert.equal((await request(reopened, 'workspace_status')).remainingShots, 6);
});

test('local MCP checks read workspace status without marking client activity or consuming a reviewed plan', { timeout: 15000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-check-'));
  const file = path.join(dir, 'studio-mcp-session.json');
  const helper = path.join(dir, 'studio-mcp.cjs');
  const handlers = new Map();
  const sender = new EventEmitter();
  const event = { sender };
  const activity = [];
  let response = { projectId: 'private-project', scenes: [{ name: 'private-scene' }] };
  let pending;
  sender.send = (channel, data) => {
    if (channel === 'studio-mcp-activity') { activity.push(data); return; }
    assert.equal(channel, 'studio-mcp-command');
    const { id, name } = data;
    if (pending) { pending(id); return; }
    const reply = name === 'prepare_shots'
      ? { projectId: 'private-project', queueId: 'ticket', total: 6 } : response;
    handlers.get('studio-mcp-reply')(event, id, reply);
  };
  const close = registerStudioMcp({ handle: (key, value) => handlers.set(key, value) }, dir, helper,
    () => ({ webContents: sender, isDestroyed: () => false }), e => e === event,
    process.platform === 'darwin' ? () => path.join(dir, 'test.sock') : undefined);
  t.after(() => { close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const settings = handlers.get('studio-mcp-settings');
  const check = handlers.get('studio-mcp-check');
  await assert.rejects(check({}));
  assert.equal(await check(event), 'disabled');
  assert.ok(!fs.existsSync(file));
  await settings(event, true);
  const original = fs.readFileSync(file, 'utf8');
  const session = JSON.parse(original);
  assert.equal(await check(event), 'helper');
  fs.writeFileSync(helper, '// fixture');
  fs.unlinkSync(file);
  assert.equal(await check(event), 'session');
  fs.writeFileSync(file, JSON.stringify({ ...session, pipe: 'different' }));
  assert.equal(await check(event), 'session');
  fs.writeFileSync(file, original);
  assert.equal(await check(event), 'ready');
  response = {};
  assert.equal(await check(event), 'save');
  response = { error: 'sensitive error' };
  assert.equal(await check(event), 'unavailable');
  assert.deepEqual(activity, []);
  assert.equal((await settings(event)).remainingShots, 6);
  assert.equal((await settings(event)).lastRequestAt, undefined);

  response = { projectId: 'private-project' };
  const { queueId, projectId } = await request(session, 'prepare_shots');
  const before = await settings(event);
  assert.ok(before.lastRequestAt > 0);
  assert.deepEqual(activity, [{ lastRequestAt: before.lastRequestAt, remainingShots: 6 }]);
  assert.equal(await check(event), 'ready');
  assert.deepEqual(await settings(event), before);
  assert.equal((await request(session, 'start_shots', { queueId, projectId })).remainingShots, 0);
  assert.equal(await check(event), 'ready');
  assert.equal(activity.length, 2);
  assert.equal(activity[1].remainingShots, 0);

  let probes = 0;
  const simultaneous = new Promise(resolve => { pending = id => { probes++; resolve(id); }; });
  const first = check(event);
  const second = check(event);
  handlers.get('studio-mcp-reply')(event, await simultaneous, { projectId });
  assert.deepEqual(await Promise.all([first, second]), ['ready', 'ready']);
  assert.equal(probes, 1);
  assert.equal(activity.length, 2);

  const received = new Promise(resolve => { pending = resolve; });
  const checking = check(event);
  const oldId = await received;
  await settings(event, false);
  await settings(event, true);
  handlers.get('studio-mcp-reply')(event, oldId, { projectId });
  assert.equal(await checking, 'disabled');
  assert.equal((await settings(event)).remainingShots, 6);
  assert.equal((await settings(event)).lastRequestAt, undefined);
});
