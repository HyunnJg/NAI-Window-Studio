const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { ProjectController } = require('../renderer/projects/projectController');
const { createWorkspaceState } = require('../renderer/preview/workspaceDraft');
test('a partial project purge refreshes the remaining targets and preserves the dirty editor', async () => {
  const remaining = new Set(['one', 'two', 'three']);
  const attempted = [];
  const f = fixture({
    listTrash: async () => ({ ok: true, value: [...remaining].map(id => ({ id })) }),
    purgeProject: async (id, confirmed) => {
      assert.equal(confirmed, true);
      attempted.push(id);
      if (id === 'two') return { ok: false, code: 'PROJECT_IO' };
      remaining.delete(id);
      return { ok: true };
    },
  });
  f.edit();
  await f.controller.list(true);
  assert.equal(await f.controller.changeTrashedProjects([...remaining], 'purge'), false);
  assert.deepEqual(attempted, ['one', 'two']);
  assert.deepEqual(f.controller.getSnapshot().projects.map(p => p.id), ['two', 'three']);
  assert.equal(f.controller.getSnapshot().error, 'PROJECT_IO');
  assert.match(f.controller.getSnapshot().batchNotice, /처리 1개 · 남은 대상 2개/);
  assert.equal(f.controller.dirty(), true);
});

test('a batch asks once before moving anything, saves first and moves the current project last', async () => {
  const moved = [];
  const f = fixture({
    trashProject: async (id) => {
      moved.push(id);
      f.calls.push('trash');
      return { ok: true };
    },
  });
  const c = f.controller;
  await c.open('current');
  const current = c.getSnapshot().id;
  f.edit();
  const ids = [current, 'other', 'other'];
  await c.trashProjects(ids);
  assert.ok(c.getSnapshot().confirm);
  await c.confirm('cancel');
  assert.deepEqual(moved, []);
  assert.ok(c.dirty());
  await c.trashProjects(ids);
  await c.confirm('save');
  assert.deepEqual(f.calls, ['open', 'save', 'trash', 'trash']);
  assert.deepEqual(moved, ['other', current]);
  assert.equal(c.getSnapshot().id, undefined);
  assert.equal(c.getSnapshot().lastTrashedProject, undefined);
});

test('a failed move leaves the dirty current project open and only the remaining targets in the list', async () => {
  const attempted = [];
  const f = fixture({
    trashProject: async (id) => {
      attempted.push(id);
      return id === 'busy' ? { ok: false, code: 'PROJECT_BUSY' } : { ok: true };
    },
    list: async () => ({ ok: true, value: [{ id: 'busy' }, { id: current }] }),
  });
  const c = f.controller;
  await c.open('current');
  const current = c.getSnapshot().id;
  f.edit();
  await c.trashProjects([current, 'one', 'busy']);
  await c.confirm('discard');
  assert.deepEqual(attempted, ['one', 'busy']);
  assert.equal(c.getSnapshot().id, current);
  assert.ok(c.dirty());
  assert.match(c.getSnapshot().batchNotice, /처리 1개 · 남은 대상 2개/);
  assert.equal(c.getSnapshot().error, 'PROJECT_BUSY');
});

test('failed manual refresh invalidates the pending target list on both tabs', async () => {
  for (const trash of [false, true]) {
    const method = trash ? 'listTrash' : 'list';
    const f = fixture({ [method]: async () => ({ ok: true, value: [{ id: 'one' }] }) });
    await f.controller.list(trash);
    const original = f.controller.getSnapshot().projects;
    f.client[method] = async () => ({ ok: false, code: 'PROJECT_IO' });
    assert.equal(await f.controller.list(trash), false);
    assert.notEqual(f.controller.getSnapshot().projects, original);
    assert.deepEqual(f.controller.getSnapshot().projects, []);
  }
});

test('the original batch error survives a second failure while refreshing', async () => {
  const f = fixture({
    trashProject: async () => ({ ok: false, code: 'PROJECT_BUSY' }),
    list: async () => ({ ok: false, code: 'PROJECT_IO' }),
  });
  await f.controller.trashProjects(['a', 'b']);
  assert.equal(f.controller.getSnapshot().error, 'PROJECT_BUSY');
  assert.match(f.controller.getSnapshot().batchNotice, /목록.*새로 고쳐/);
});

test('a failed refresh never offers the stale list for another batch', async () => {
  const f = fixture({
    listTrash: async () => ({ ok: true, value: [{ id: 'one' }] }),
    restoreProject: async () => ({ ok: true }),
  });
  await f.controller.list(true);
  f.client.listTrash = async () => ({ ok: false, code: 'PROJECT_IO' });
  assert.equal(await f.controller.changeTrashedProjects(['one'], 'restore'), false);
  assert.deepEqual(f.controller.getSnapshot().projects, []);
  assert.match(f.controller.getSnapshot().batchNotice, /1개 성공 확인.*새로 고쳐/);
});

function fixture(overrides = {}) {
  let workspace = createWorkspaceState(),
    tasks = false,
    calls = [];
  const snapshot = (
    content,
    id = '11111111-1111-4111-8111-111111111111',
    revision = 'a'.repeat(64),
  ) => ({
    project: {
      format: 'sdstudio-workspace',
      version: 1,
      id,
      ...structuredClone(content),
      images: [],
    },
    revision,
  });
  const client = {
    create: async (c) => {
      calls.push('create');
      return { ok: true, value: snapshot(c) };
    },
    save: async (id, r, c) => {
      calls.push('save');
      return { ok: true, value: snapshot(c, id, 'b'.repeat(64)) };
    },
    copy: async (id, r, c) => {
      calls.push('copy');
      return {
        ok: true,
        value: snapshot(c, '22222222-2222-4222-8222-222222222222'),
      };
    },
    open: async () => {
      calls.push('open');
      return {
        ok: true,
        value: snapshot({
          name: 'opened',
          selectedSceneId: workspace.selectedSceneId,
          scenes: workspace.scenes,
        }),
      };
    },
    list: async () => ({ ok: true, value: [] }),
    history: async () => ({ ok: true, value: [] }),
    recover: async () => {
      calls.push('recover');
      return {
        ok: true,
        value: snapshot({
          name: 'recovered',
          selectedSceneId: workspace.selectedSceneId,
          scenes: workspace.scenes,
        }),
      };
    },
    ...overrides,
  };
  const controller = new ProjectController({
    client,
    workspace: () => workspace,
    busy: () => tasks,
    reset: () => {
      workspace = createWorkspaceState();
    },
    apply: (s) => {
      workspace = {
        ...createWorkspaceState(),
        scenes: s.project.scenes,
        selectedSceneId: s.project.selectedSceneId,
        draft: s.project.scenes.find((scene) => scene.id === s.project.selectedSceneId).draft,
      };
    },
  });
  return {
    controller,
    client,
    calls,
    edit: () => {
      workspace = {
        ...workspace,
        draft: { ...workspace.draft, prompt: 'edited' },
      };
    },
    busy: (v) => {
      tasks = v;
    },
    get workspace() {
      return workspace;
    },
  };
}
test('explicit save snapshots the authoritative editor and saving never records example images or queue state', async () => {
  const f = fixture();
  assert.equal(f.controller.dirty(), false);
  f.edit();
  assert.equal(f.controller.dirty(), true);
  await f.controller.save();
  assert.equal(f.controller.dirty(), false);
  assert.deepEqual(f.calls, ['create']);
  await f.controller.save();
  assert.deepEqual(f.calls, ['create', 'save']);
  assert.equal(f.controller.content().scenes[0].draft.prompt, 'edited');
  assert.equal('results' in f.controller.content(), false);
});
test('open/new/recover dirty guard has save/discard/cancel choices and failed save preserves both input and intent', async () => {
  const f = fixture({
    save: async () => ({ ok: false, code: 'PROJECT_CONFLICT' }),
  });
  await f.controller.save();
  f.edit();
  await f.controller.open('other');
  assert.ok(f.controller.getSnapshot().confirm);
  await f.controller.confirm('save');
  assert.equal(f.controller.getSnapshot().error, 'PROJECT_CONFLICT');
  assert.ok(f.controller.getSnapshot().confirm);
  assert.equal(f.workspace.draft.prompt, 'edited');
  await f.controller.confirm('cancel');
  assert.equal(f.controller.getSnapshot().confirm, undefined);
  assert.equal(f.calls.includes('open'), false);
  await f.controller.open('other');
  await f.controller.confirm('discard');
  assert.equal(f.controller.getSnapshot().name, 'opened');
  assert.equal(f.controller.dirty(), false);
  f.edit();
  await f.controller.newProject();
  await f.controller.confirm('cancel');
  assert.equal(f.workspace.draft.prompt, 'edited');
  await f.controller.recover('other', 'a'.repeat(64));
  await f.controller.confirm('discard');
  assert.equal(f.controller.getSnapshot().name, 'recovered');
});
test('pending/running tasks and an in-flight storage request prevent project switching and leave approval', async () => {
  let release;
  const f = fixture({
    create: () =>
      new Promise((r) => {
        release = r;
      }),
  });
  f.busy(true);
  await f.controller.open('other');
  assert.deepEqual(f.calls, []);
  assert.equal(await f.controller.prepareLeave(), false);
  f.busy(false);
  const task = f.controller.save();
  assert.ok(f.controller.getSnapshot().operation);
  await f.controller.open('other');
  assert.equal(await f.controller.prepareLeave(), false);
  release({ ok: false, code: 'PROJECT_IO' });
  await task;
  assert.equal(f.controller.getSnapshot().operation, '');
});
test('busy/limit copy route keeps existing identity until success and input-only copy is explicit', async () => {
  const f = fixture({
    save: async () => ({ ok: false, code: 'PROJECT_BUSY' }),
  });
  await f.controller.save();
  f.edit();
  await f.controller.save();
  const original = f.controller.getSnapshot().id;
  assert.equal(f.controller.getSnapshot().error, 'PROJECT_BUSY');
  await f.controller.copy();
  assert.notEqual(f.controller.getSnapshot().id, original);
  assert.ok(f.calls.includes('copy'));
  assert.equal(f.controller.dirty(), false);
  f.edit();
  await f.controller.copy(true);
  assert.match(f.controller.getSnapshot().message, /PNG는 복사하지/);
  assert.equal(f.calls.at(-1), 'create');
});
test('close/restart waits for a decision and an edit after a captured save remains dirty', async () => {
  const f = fixture();
  f.edit();
  const leave = f.controller.prepareLeave();
  assert.ok(f.controller.getSnapshot().confirm);
  await f.controller.confirm('cancel');
  assert.equal(await leave, false);
  assert.equal(f.workspace.draft.prompt, 'edited');
  const leaveAgain = f.controller.prepareLeave();
  await f.controller.confirm('save');
  assert.equal(await leaveAgain, true);
  assert.equal(f.controller.dirty(), false);
  let release;
  const g = fixture({
    create: () =>
      new Promise((r) => {
        release = r;
      }),
  });
  const save = g.controller.save();
  g.edit();
  release({
    ok: true,
    value: { project: { ...g.controller.content(), id: 'x', images: [] }, revision: 'a' },
  });
  await save;
  assert.equal(g.controller.dirty(), true);
});

test('stopped storage has specific UI guidance and manual restart preserves dirty input and failed-save intent', async () => {
  let saves = 0,
    restarts = 0;
  const f = fixture({
    save: async () => {
      saves++;
      return { ok: false, code: 'PROJECT_SERVICE_STOPPED' };
    },
    restartStorage: async () => {
      restarts++;
      return { ok: true };
    },
  });
  await f.controller.save();
  f.edit();
  const leaving = f.controller.prepareLeave();
  await f.controller.confirm('save');
  assert.equal(f.controller.getSnapshot().error, 'PROJECT_SERVICE_STOPPED');
  assert.match(f.controller.getSnapshot().message, /다시 시작/);
  assert.ok(f.controller.getSnapshot().confirm);
  await f.controller.restartStorage();
  assert.equal(restarts, 1);
  assert.equal(saves, 1);
  assert.equal(f.workspace.draft.prompt, 'edited');
  assert.equal(f.controller.dirty(), true);
  assert.ok(f.controller.getSnapshot().confirm);
  await f.controller.confirm('cancel');
  assert.equal(await leaving, false);
});

test('generated revision preserves current input and uses actual persisted content as dirty baseline; an explicit result-only new project adopts its input', async () => {
  const f = fixture();
  await f.controller.save();
  const id = f.controller.getSnapshot().id;
  const stored = f.controller.content();
  f.edit();
  f.controller.acceptGenerated({
    project: {
      ...stored,
      id,
      images: [],
      format: 'sdstudio-workspace',
      version: 1,
    },
    revision: 'c'.repeat(64),
  });
  assert.equal(f.controller.dirty(), true);
  assert.equal(f.workspace.draft.prompt, 'edited');
  const content = f.controller.content();
  f.controller.acceptGenerated(
    {
      project: {
        ...content,
        id: '22222222-2222-4222-8222-222222222222',
        images: [],
        format: 'sdstudio-workspace',
        version: 1,
      },
      revision: 'd'.repeat(64),
    },
    true,
  );
  assert.equal(f.controller.dirty(), false);
  assert.equal(f.workspace.draft.prompt, 'edited');
});

test('result metadata comes from the accepted snapshot without a second open; clearing/new input drops the old record list', async () => {
  const f = fixture();
  await f.controller.save();
  const current = f.controller.getSnapshot();
  const content = f.controller.content();
  const image = { id: '33333333-3333-4333-8333-333333333333', seed: 0, draft: content.scenes[0].draft, pngBytes: 120 };
  const snapshot = {
    project: {
      ...content,
      id: current.id,
      images: [image],
      format: 'sdstudio-workspace',
      version: 2,
    },
    revision: 'c'.repeat(64),
  };
  f.controller.acceptGenerated(snapshot);
  assert.deepEqual(f.controller.getSnapshot().imageRecords, [image]);
  assert.equal(f.controller.dirty(), false);
  snapshot.project.images[0].seed = 99;
  assert.equal(f.controller.getSnapshot().imageRecords[0].seed, 0);
  assert.deepEqual(f.calls, ['create']);
  await f.controller.newProject();
  assert.deepEqual(f.controller.getSnapshot().imageRecords, []);
});

test('preset presentation scope changes on new input and explicit reopen, not routine saves', async () => {
  const {controller}=fixture();
  const initial=controller.getSnapshot().inputEpoch;
  assert.equal(await controller.save(),true);
  assert.equal(controller.getSnapshot().inputEpoch,initial);
  await controller.newProject();
  assert.equal(controller.getSnapshot().inputEpoch,initial+1);
  assert.equal(await controller.save(),true);
  assert.equal(controller.getSnapshot().inputEpoch,initial+1);
  await controller.open(controller.getSnapshot().id);
  assert.equal(controller.getSnapshot().inputEpoch,initial+2);
});

test('result scenes reproduce the bound request after wildcards, across models and image inputs', async () => {
  const { randomUUID } = require('node:crypto');
  const {
    createConnectedWorkspaceState,
  } = require('../renderer/generation/connectedDraft');
  const { bindBasicGeneration } = require('../main/nai/workspaceBinding');
  const asset = () => ({
    id: randomUUID(),
    sourceHash: 'a'.repeat(64),
    uploadHash: 'b'.repeat(64),
    sourceBytes: 2,
    uploadBytes: 2,
    width: 832,
    height: 1216,
  });
  const cards = ['character', 'outfit', 'style'].map((role, i) => ({
    ...asset(),
    role,
    strength: i + 1,
    preferSameOutfit: false,
  }));
  const data = Uint8Array.of(1, 2);
  const v5 = createConnectedWorkspaceState().draft;
  const legacy = createConnectedWorkspaceState('v4.5').draft;
  for (const [draft, uploads] of [
    [
      {
        ...v5,
        transparentBackground: true,
        reference: cards[0],
        additionalReferences: cards.slice(1),
        img2img: { ...asset(), strength: 0.45, noise: 0.1 },
      },
      { references: [data, Uint8Array.of(3), Uint8Array.of(4)], img2img: data },
    ],
    [
      {
        ...legacy,
        model: 'nai-diffusion-3',
        resolution: '832x1216',
        inpaintSource: asset(),
        inpaintMask: asset(),
      },
      { inpaintSource: data, inpaintMask: Uint8Array.of(5) },
    ],
    [legacy, {}],
  ]) {
    const source = {
      id: 'removed-scene',
      draft: {
        ...draft,
        prompt: '<set.weather>',
        pieces: [{ key: 'set.weather', text: '{rain|sun}' }],
      },
    };
    const bound = bindBasicGeneration(source, () => 0, uploads);
    const image = { ...bound.input, id: randomUUID(), pngBytes: 2 };
    let snapshot;
    const f = fixture({
      save: async (id, revision, content) => {
        assert.equal(revision, snapshot.revision);
        return {
          ok: true,
          value: { ...snapshot, project: { ...snapshot.project, ...content } },
        };
      },
    });
    await f.controller.save();
    snapshot = {
      revision: 'c'.repeat(64),
      project: {
        ...f.controller.content(),
        id: f.controller.getSnapshot().id,
        images: [image],
      },
    };
    f.controller.acceptGenerated(snapshot);
    f.edit();
    assert.ok(await f.controller.createSceneFromResult(image.id));
    const restored = f.workspace.scenes.at(-1);
    assert.equal(restored.name, '컷 1 · 시드 0');
    assert.equal(f.workspace.scenes[0].draft.prompt, 'edited');
    assert.equal(f.workspace.selectedSceneId, restored.id);
    assert.equal(restored.draft.seed, '0');
    assert.deepEqual(f.workspace.draft, {
      ...image.draft,
      seedMode: 'fixed',
      seed: '0',
    });
    assert.deepEqual(
      bindBasicGeneration(restored, assert.fail, uploads).request,
      bound.request,
    );
  }
});

test('restoring descendants replaces previous cut captions and preserves descriptive text', async () => {
  for (const [source, expected] of [
    ['항구 · 슬픔 · 컷 4 · 시드 0', '항구 · 슬픔 · 컷 1 · 시드 12'],
    [
      '항구 · 슬픔 · 컷 4 · 시드 0 · 컷 6 · 시드 7',
      '항구 · 슬픔 · 컷 1 · 시드 12',
    ],
    ['컷 4 · 시드 0', '컷 1 · 시드 12'],
    ['의상 컷 4 · 시드 7 메모', '의상 컷 4 · 시드 7 메모 · 컷 1 · 시드 12'],
  ]) {
    const f = fixture();
    f.workspace.scenes[0].name = source;
    await f.controller.save();
    const content = f.controller.content();
    const image = {
      id: 'result',
      pngBytes: 2,
      sceneId: content.scenes[0].id,
      draft: content.scenes[0].draft,
      seed: 12,
    };
    f.controller.acceptGenerated({
      project: {
        ...content,
        id: f.controller.getSnapshot().id,
        images: [image],
      },
      revision: 'c'.repeat(64),
    });
    assert.ok(await f.controller.createSceneFromResult(image.id));
    assert.equal(f.workspace.scenes.at(-1).name, expected);
    assert.equal(f.workspace.scenes[0].name, source);
  }
});

test('failed result-scene writes, imported PNGs and full projects leave the editor intact', async () => {
  let writes = 0;
  const f = fixture({
    save: async () => {
      writes++;
      return { ok: false, code: 'PROJECT_CONFLICT' };
    },
  });
  await f.controller.save();
  const initial = f.controller.content();
  const image = {
    id: 'result',
    pngBytes: 2,
    draft: initial.scenes[0].draft,
    seed: 7,
  };
  f.controller.acceptGenerated({
    project: {
      ...initial,
      id: f.controller.getSnapshot().id,
      images: [image, { id: 'imported', origin: 'v3-pick', pngBytes: 2 }],
    },
    revision: 'c'.repeat(64),
  });
  f.edit();
  const before = structuredClone(f.workspace);
  assert.equal(await f.controller.createSceneFromResult('imported'), false);
  assert.equal(await f.controller.createSceneFromResult('missing'), false);
  assert.equal(writes, 0);
  assert.equal(await f.controller.createSceneFromResult('result'), false);
  assert.equal(f.controller.getSnapshot().error, 'PROJECT_CONFLICT');
  assert.deepEqual(f.workspace, before);
  const { scenes } = require('../workspaceProject').PROJECT_LIMITS;
  while (f.workspace.scenes.length < scenes)
    f.workspace.scenes.push({
      ...initial.scenes[0],
      id: String(f.workspace.scenes.length),
    });
  assert.equal(await f.controller.createSceneFromResult('result'), false);
  assert.equal(f.controller.getSnapshot().error, 'PROJECT_LIMIT');
  assert.equal(writes, 1);
});

test('an edit delivered during result-scene saving remains in the original scene and stays dirty', async () => {
  let finish;
  const f = fixture({
    save: (id, revision, content) =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            ok: true,
            value: { project: { ...content, id, images: [image] }, revision },
          });
      }),
  });
  f.workspace.scenes[0].name = '👩‍🎨'.repeat(22) + ' · 기쁨';
  await f.controller.save();
  const initial = f.controller.content();
  const image = {
    id: 'result',
    sceneId: initial.scenes[0].id,
    pngBytes: 2,
    draft: initial.scenes[0].draft,
    seed: 7,
  };
  f.controller.acceptGenerated({
    project: { ...initial, id: f.controller.getSnapshot().id, images: [image] },
    revision: 'c'.repeat(64),
  });
  const write = f.controller.createSceneFromResult(image.id);
  f.edit();
  finish();
  assert.ok(await write);
  assert.equal(f.workspace.scenes[0].draft.prompt, 'edited');
  assert.equal(f.workspace.scenes.at(-1).id, f.workspace.selectedSceneId);
  const name = f.workspace.scenes.at(-1).name;
  assert.ok(name.length <= 120);
  assert.match(name, /^…(?:👩‍🎨)+ · 기쁨 · 컷 1 · 시드 7$/u);
  assert.ok(f.controller.dirty());
});
