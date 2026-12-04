const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
require.extensions['.css'] = () => {};
const Controls =
  require('../renderer/componenets/WorkspaceProjectControls').default;
const { ProjectController } = require('../renderer/projects/projectController');
const { createWorkspaceState } = require('../renderer/preview/workspaceDraft');
const { blankRecipe } = require('../renderer/generation/sceneRecipe');
const { storageKey } = require('../renderer/generation/savedRecipes');

const recipe = (name) => ({ ...blankRecipe(), name });
const ok = (value) => ({ ok: true, value });

function workspace(
  t,
  { saved = [], incoming = [], nativeError, afterImport } = {},
) {
  const values = new Map([[storageKey, JSON.stringify(saved)]]);
  let writable = true;
  const descriptor = Object.getOwnPropertyDescriptor(global, 'localStorage');
  Object.defineProperty(global, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        if (!writable) throw Error('full');
        values.set(key, value);
      },
    },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(global, 'localStorage', descriptor);
    else delete global.localStorage;
  });
  let state = createWorkspaceState();
  const calls = [];
  let progress;
  const snapshot = (content, id, revision) => ({
    project: { ...content, id, images: [] },
    revision,
  });
  const controller = new ProjectController({
    workspace: () => state,
    busy: () => false,
    apply: ({ project }) => {
      state = {
        ...state,
        scenes: project.scenes,
        selectedSceneId: project.selectedSceneId,
        draft: project.scenes.find(
          (scene) => scene.id === project.selectedSceneId,
        ).draft,
      };
    },
    client: {
      list: async () => ok([]),
      onBackupProgress(listener) {
        progress = listener;
        return () => { progress = undefined; };
      },
      async create(content) {
        calls.push(['create', content.name]);
        return ok(snapshot(content, 'original', 'first'));
      },
      async save(id, revision, content) {
        calls.push(['save', id, revision, content.name]);
        return ok(snapshot(content, id, 'next'));
      },
      async backupWorkspace(id, revision, recipes) {
        calls.push(['backup', id, revision, recipes]);
        return ok('백업 폴더');
      },
      async inspectBackup() {
        return ok({ ticket: 'chosen', name: '이전 작업', recipes: incoming });
      },
      async restoreBackup(ticket) {
        calls.push(['restore', ticket]);
        if (nativeError) return { ok: false, code: nativeError };
        await afterImport?.(values);
        return ok(
          snapshot(
            { ...controller.content(), name: '이전 작업' },
            'restored',
            'r',
          ),
        );
      },
    },
  });
  let renderer;
  act(() => {
    renderer = create(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(Controls, {
          controller,
          connected: true,
          mode: 'bar',
          locked: false,
        }),
        React.createElement(Controls, {
          controller,
          mode: 'dialogs',
          connected: true,
          locked: false,
        }),
      ),
      { createNodeMock: () => ({ showModal() {}, close() {}, focus() {} }) },
    );
  });
  t.after(() => act(() => renderer.unmount()));
  const byId = (id) => renderer.root.findByProps({ 'data-testid': id });
  return {
    controller,
    progress: () => progress,
    calls,
    byId,
    editPrompt: (prompt) => {
      state = { ...state, draft: { ...state.draft, prompt } };
    },
    click: (id) =>
      act(async () => {
        await byId(id).props.onClick();
      }),
    recipes: () => JSON.parse(values.get(storageKey)),
    allowWrites: (allowed) => {
      writable = allowed;
    },
  };
}

test('project manager backs up the saved revision with only checked recipes', async (t) => {
  const used = recipe('이 프로젝트'),
    unrelated = recipe('다른 프로젝트');
  const f = workspace(t, { saved: [used, unrelated] });
  await f.click('project-save');
  act(() => f.controller.setName('편집한 씬 작업'));
  await f.click('project-list');
  await f.click('project-backup');
  const checks = f
    .byId('project-backup-dialog')
    .findAllByProps({ type: 'checkbox' });
  assert.deepEqual(
    checks.map((item) => item.props.checked),
    [true, true],
  );
  act(() => checks[1].props.onChange({ target: { checked: false } }));
  await f.click('project-backup-write');
  assert.deepEqual(f.calls, [
    ['create', '새 프로젝트'],
    ['save', 'original', 'first', '편집한 씬 작업'],
    ['backup', 'original', 'next', [used]],
  ]);
  assert.match(f.controller.getSnapshot().backupDialog.message, /백업 폴더/);
  assert.deepEqual(f.recipes(), [used, unrelated]);
});

test('restore is reachable on first launch, respects unsaved cancel, then opens and merges', async (t) => {
  const saved = recipe('기존'),
    incoming = recipe('복원');
  const f = workspace(t, { saved: [saved], incoming: [incoming] });
  assert.equal(f.controller.getSnapshot().id, undefined);
  await f.click('project-list');
  assert.equal(f.byId('project-backup-restore').props.disabled, false);
  act(() => f.controller.setName('새 입력 편집'));
  await f.click('project-backup-restore');
  await f.click('project-backup-apply');
  assert.ok(f.controller.getSnapshot().confirm);
  await f.click('project-confirm-cancel');
  assert.deepEqual(f.calls, []);
  assert.equal(f.controller.getSnapshot().name, '새 입력 편집');
  await f.click('project-backup-apply');
  await f.click('project-confirm-save');
  assert.deepEqual(f.calls, [
    ['create', '새 입력 편집'],
    ['restore', 'chosen'],
  ]);
  assert.equal(f.controller.getSnapshot().id, 'restored');
  assert.deepEqual(f.recipes(), [saved, incoming]);
  assert.deepEqual(f.byId('project-backup-dialog').findAllByType('li').map(item => item.children[0]), [incoming.name]);
  assert.equal(f.controller.getSnapshot().restoredLibraryEpoch, 1);
});

test('different same-name recipe blocks native restore and keeps existing project and recipe', async (t) => {
  const saved = recipe('중복');
  const f = workspace(t, {
    saved: [saved],
    incoming: [{ ...saved, styleId: 'different' }],
  });
  await f.click('project-backup-restore');
  await f.click('project-backup-apply');
  assert.deepEqual(f.calls, []);
  assert.equal(f.controller.getSnapshot().id, undefined);
  assert.deepEqual(f.recipes(), [saved]);
  assert.match(f.controller.getSnapshot().backupNotice, /같은 이름/);
});

test('restore holds the close guard, blocks repeated requests, and preserves an edit that arrives during import', async (t) => {
  let release;
  const f = workspace(t, { afterImport: () => new Promise((resolve) => { release = resolve; }) });
  await f.click('project-backup-restore');
  await act(async () => {
    const importing = f.controller.importBackup();
    assert.ok(f.controller.getSnapshot().operation);
    f.progress()(32, 640);
    assert.match(f.controller.getSnapshot().backupProgress, /32\/640/);
    assert.equal(await f.controller.prepareLeave(), false);
    await f.controller.importBackup();
    f.editPrompt('늦게 도착한 편집');
    release();
    await importing;
  });
  assert.deepEqual(f.calls, [['restore', 'chosen']]);
  assert.equal(f.progress(), undefined);
  assert.equal(f.controller.getSnapshot().backupProgress, undefined);
  assert.equal(f.controller.getSnapshot().id, undefined);
  assert.match(f.controller.getSnapshot().backupDialog.message, /프로젝트 목록에서/);
  assert.equal(f.controller.content().scenes[0].draft.prompt, '늦게 도착한 편집');
});

test('failed native restore preserves local recipes and stays on the current project', async (t) => {
  const saved = recipe('기존');
  const f = workspace(t, {
    saved: [saved],
    incoming: [recipe('복원')],
    nativeError: 'PROJECT_BACKUP_PRESET_CONFLICT',
  });
  await f.click('project-backup-restore');
  await f.click('project-backup-apply');
  assert.equal(f.controller.getSnapshot().backupDialog.kind, 'import');
  assert.equal(f.controller.getSnapshot().id, undefined);
  assert.deepEqual(f.recipes(), [saved]);
  assert.match(
    f.byId('project-backup-dialog').findByProps({ role: 'alert' }).props
      .children,
    /프리셋.*충돌/,
  );
});

test('recipe storage failure offers a recipes-only retry and preserves intervening additions', async (t) => {
  const incoming = recipe('백업 조합'), second = recipe('둘째 조합'),
    extra = recipe('새로 저장한 조합');
  const f = workspace(t, {
    incoming: [incoming, second],
    afterImport: (values) => values.set(storageKey, JSON.stringify([extra])),
  });
  f.allowWrites(false);
  await f.click('project-backup-restore');
  await f.click('project-backup-apply');
  assert.equal(f.controller.getSnapshot().id, 'restored');
  assert.deepEqual(f.recipes(), [extra]);
  assert.match(f.controller.getSnapshot().backupNotice, /저장 공간/);
  f.allowWrites(true);
  await f.click('project-backup-retry');
  assert.deepEqual(f.recipes(), [extra, incoming, second]);
  assert.deepEqual(f.byId('project-backup-dialog').findAllByType('li').map(item => item.children[0]), [incoming.name, second.name]);
  assert.deepEqual(f.calls, [['restore', 'chosen']]);
  assert.equal(f.controller.getSnapshot().restoredLibraryEpoch, 2);
});
