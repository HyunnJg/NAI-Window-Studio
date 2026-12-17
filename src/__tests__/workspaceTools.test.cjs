const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createWorkspaceTools } = require('../renderer/generation/workspaceTools');

test('workspace dialogs block MCP preparation without disabling stop on an active queue', () => {
  const { workspaceToolAccess } = require('../renderer/generation/useWorkspaceTools');
  const idle = { intervalValid: true };
  assert.equal(workspaceToolAccess(idle).canPrepare, true);
  for (const field of ['locked', 'vibeOpen', 'previewOpen', 'operating', 'queuePlan',
    'singlePlan', 'interruption', 'libraryBlocking', 'converterBusy']) {
    const access = workspaceToolAccess({ ...idle, [field]: true, queue: { running: true, items: [] } });
    assert.equal(access.canPrepare, false, field);
    assert.equal(access.canStop, true);
  }
  const pending = { items: [{ status: 'pending' }] };
  assert.equal(workspaceToolAccess({ ...idle, queue: pending }).canPrepare, false);
  assert.equal(workspaceToolAccess({ ...idle, queue: { ...pending, stopped: true } }).canPrepare, true);
  assert.equal(workspaceToolAccess({ ...idle, stopSent: true }).canStart, false);
  assert.equal(workspaceToolAccess({ ...idle, vibeOpen: true }).canSuggest, true);
  assert.equal(workspaceToolAccess({ ...idle, vibeOpen: true, locked: true }).canSuggest, false);
});

function fixture() {
  const calls = [];
  const scenes = ['a', 'b', 'c'].map(id => ({ id, name: 'same', draft: { prompt: 'private' } }));
  const port = {
    enabled: true, canSuggest: true, canPrepare: true, canStart: true, canStop: true,
    view: { id: 'project', revision: 'saved', inputEpoch: 0, imageRecords: [
      { id: 'one', sceneId: 'b', path: 'private' }, { id: 'two', sceneId: 'a' },
    ] },
    state: { selectedSceneId: 'b', scenes, draft: scenes[1].draft },
    dirty: () => false,
    picks: async () => ({ ok: true, value: ['one', 'trashed'] }),
    suggest: async (request, id) => {
      calls.push({ request, id });
      return { ok: true, suggestion: { cuts: [], repeats: 2 } };
    },
    prepare: async (ids, count) => {
      calls.push('prepare');
      port.plan = { ticket: 'hidden', total: ids.length * count, queueId: 'queue', intervalSeconds: 20,
        items: Array.from({ length: count }, (_, i) => ids.map(sceneId =>
          ({ sceneId, sceneName: 'same', repeat: i + 1, seed: 42, status: 'pending' }))).flat() };
      port.queue = { id: 'queue', projectId: 'project', items: port.plan.items };
      return port.plan;
    },
    start: () => calls.push('start'),
    stop: async ticket => { calls.push(ticket); return true; },
  };
  const tools = createWorkspaceTools(() => ({ ...port }));
  const call = (name, args = {}, session = 'mcp') => tools.mcp({ name, args, session });
  const prepare = { projectId: 'project', revision: 'saved', sceneIds: ['a', 'b', 'c'], repeats: 2 };
  const action = { projectId: 'project', queueId: 'queue' };
  return { tools, port, calls, call, prepare, action };
}

test('Vibe and MCP read the same current scenes, but a proposal cannot borrow MCP tools or send project data', async () => {
  const { tools, calls, call, prepare } = fixture();
  const vibe = tools.vibe();
  const request = { instruction: 'three expressions', style: 'test', characters: [] };
  await vibe.suggest(request, 'first');
  assert.deepEqual(calls, [{ request, id: 'first' }]);
  const external = await call('workspace_status');
  assert.deepEqual(external.picked, [{ id: 'one', sceneId: 'b' }]);
  assert.deepEqual(vibe.status, { projectId: 'project', revision: 'saved', selectedSceneId: 'b',
    scenes: ['a', 'b', 'c'].map(id => ({ id, name: 'same' })) });
  assert.deepEqual(vibe.status.scenes, external.scenes);
  assert.equal(vibe.status.selectedSceneId, external.selectedSceneId);
  assert.doesNotMatch(JSON.stringify(external), /private|trashed/);
  assert.deepEqual(Object.keys(vibe).sort(), ['isCurrent', 'reviewImages', 'status', 'suggest']);
  assert.deepEqual(vibe.reviewImages().sources.map(s => [s.id, s.number]), [['two', 2], ['one', 1]]);
  await assert.rejects(call('suggest', { ...request, session: 'mcp' }));
  await assert.rejects(call('prepare_shots', { ...prepare, session: 'mcp' }, ''));
  assert.equal(calls.length, 1);
});

test('review only offers current references saved in this scene with identical IDs and hashes', () => {
  const { tools, port } = fixture();
  const reference = { id: 'card', uploadHash: 'one', sourceHash: 'original' };
  const added = { id: 'added', uploadHash: 'two', sourceHash: 'new' };
  const draft = { reference, additionalReferences: [added] };
  const save = (id, saved) => {
    port.view.baseline = JSON.stringify({ scenes: [{ id, draft: saved }] });
  };
  port.state.draft = draft;
  const check = (ids, pending) => {
    const view = tools.vibe().reviewImages();
    assert.deepEqual(view.sources.filter(s => s.kind === 'reference').map(s => s.id).sort(), ids);
    assert.equal(view.unsavedReferences, pending);
    assert.equal(view.sources.filter(s => s.kind === 'result').length, 2);
  };
  save('a', draft);
  check([], true); // Duplicated but not yet saved in scene b.
  save('b', { reference });
  check(['card'], true);
  save('b', { reference: { ...reference, uploadHash: 'old' } });
  check([], true);
  save('b', draft);
  check(['added', 'card'], false);
  port.state.draft = { ...draft, prompt: 'unsaved unrelated text' };
  check(['added', 'card'], false);
  port.state.draft = {};
  check([], false);
});

test('an old status or proposal cannot follow a project switch, input change or revocation', async () => {
  for (const change of [
    p => { p.view = { ...p.view, id: 'other' }; },
    p => { p.view = { ...p.view, revision: 'new' }; },
    p => { p.view = { ...p.view, inputEpoch: 1 }; },
    p => { p.state = { ...p.state, selectedSceneId: 'a' }; },
    p => { p.state = { ...p.state, draft: { prompt: 'edited' } }; },
    p => { p.enabled = false; },
  ]) {
    const { tools, port, call } = fixture();
    const vibe = tools.vibe();
    const reply = vibe.suggest({}, 'old');
    const reading = call('workspace_status');
    change(port);
    assert.equal(vibe.isCurrent(), false);
    assert.throws(() => vibe.reviewImages());
    assert.equal((await reply).ok, false);
    await assert.rejects(reading);
  }
});

test('only the preparing connection can start once or stop its exact review, never revealing the ticket', async () => {
  const { call, port, prepare, action, calls } = fixture();
  for (const change of [{ repeats: 3 }, { revision: 'old' }, { sceneIds: ['a', 'a'] }, { sceneIds: ['missing'] }])
    await assert.rejects(call('prepare_shots', { ...prepare, ...change }));
  const plan = await call('prepare_shots', prepare);
  assert.equal(plan.total, 6);
  assert.deepEqual(plan.items.map(i => i.repeat), [1, 1, 1, 2, 2, 2]);
  assert.doesNotMatch(JSON.stringify(plan), /seed|hidden/);
  for (const name of ['start_shots', 'stop_shots']) {
    await assert.rejects(call(name, { ...action, session: 'mcp' }, 'other'));
    await assert.rejects(call(name, { ...action, queueId: 'other' }));
  }
  assert.equal((await call('start_shots', action)).accepted, true);
  await assert.rejects(call('start_shots', action));
  port.plan = undefined;
  port.view = { ...port.view, revision: 'after-png' };
  assert.deepEqual(await call('stop_shots', action), { stopRequested: true, queueId: 'queue' });
  assert.deepEqual(calls, ['prepare', 'start', 'hidden']);
});

test('stale inputs, a replaced review or a closed editor cannot trigger work', async () => {
  for (const change of [
    p => { p.view = { ...p.view, revision: 'new' }; },
    p => { p.dirty = () => true; },
    p => { p.plan = { ...p.plan, ticket: 'resumed' }; },
    p => { p.enabled = false; },
  ]) {
    const { call, port, prepare, action, calls } = fixture();
    await call('prepare_shots', prepare);
    change(port);
    await assert.rejects(call('start_shots', action));
    assert.deepEqual(calls, ['prepare']);
  }
  const { tools, port, calls } = fixture();
  const vibe = tools.vibe();
  port.canSuggest = false;
  assert.equal(tools.vibe().status, undefined);
  assert.equal((await vibe.suggest({}, 'old')).ok, false);
  assert.deepEqual(calls, []);
});

test('the opaque revision follows unsaved input and becomes the saved revision on review', async () => {
  const { tools, call, port, prepare, action, calls } = fixture();
  port.dirty = () => true;
  await assert.rejects(call('prepare_shots', prepare));
  const before = await call('workspace_status');
  assert.notEqual(before.revision, prepare.revision);
  assert.equal(tools.vibe().status.revision, before.revision);
  port.state = { ...port.state, draft: { prompt: 'local edit' } };
  await assert.rejects(call('prepare_shots', { ...prepare, revision: before.revision }));
  const { revision } = await call('workspace_status');
  const save = port.prepare;
  port.prepare = async (...args) => {
    port.view = { ...port.view, revision: 'after-save' };
    port.dirty = () => false;
    return save(...args);
  };
  await call('prepare_shots', { ...prepare, revision });
  await call('start_shots', action);
  assert.deepEqual(calls, ['prepare', 'start']);
});

test('a project change during preparation revokes only the new approval', async () => {
  for (const change of [
    p => { p.dirty = () => true; },
    p => { p.view = { ...p.view, id: 'changed' }; },
    p => { p.enabled = false; },
  ]) {
    const { call, port, prepare, action, calls } = fixture();
    const pending = call('prepare_shots', prepare);
    change(port);
    await assert.rejects(pending);
    assert.deepEqual(calls, ['prepare', 'hidden']);
    await assert.rejects(call('start_shots', action));
  }
});

test('a delayed stop cannot erase a newer review, nor can it be requested twice', async () => {
  const { call, port, prepare, action, calls } = fixture();
  await call('prepare_shots', prepare);
  let finish;
  port.stop = () => new Promise(resolve => { finish = resolve; });
  const pending = call('stop_shots', action);
  await assert.rejects(call('stop_shots', action));
  await assert.rejects(call('start_shots', action));
  const next = port.prepare;
  port.prepare = async (...args) => {
    await next(...args);
    port.queue.id = 'new';
    return port.plan = { ...port.plan, queueId: 'new', ticket: 'fresh' };
  };
  await call('prepare_shots', prepare, 'another');
  finish(true);
  await pending;
  await call('start_shots', { ...action, queueId: 'new' }, 'another');
  assert.deepEqual(calls, ['prepare', 'prepare', 'start']);
});
