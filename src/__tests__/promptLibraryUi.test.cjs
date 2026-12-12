const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const Library = require('../renderer/componenets/PromptLibrary').default;
const Characters =
  require('../renderer/componenets/ConnectedCharacters').default;
const {
  createConnectedWorkspaceState,
} = require('../renderer/generation/connectedDraft');
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function fixture(t, overrides = {}, props = {}) {
  const draft = createConnectedWorkspaceState().draft;
  let snapshot = { revision: '0'.repeat(64), entries: [] },
    saves = 0,
    applied = [],
    closed = 0;
  const guards = [];
  const leaveRef = React.createRef();
  const client = {
    read: async () => ({ ok: true, value: snapshot }),
    save: async (_rev, content, id) => {
      saves++;
      snapshot = {
        revision: 'a'.repeat(64),
        entries: [
          {
            ...content,
            id: id ?? '11111111-1111-1111-1111-111111111111',
            deleted: false,
          },
        ],
      };
      return { ok: true, value: snapshot };
    },
    ...overrides,
  };
  let renderer;
  await act(async () => {
    renderer = create(
      React.createElement(Library, {
        client,
        draft,
        kind: 'main',
        locked: false,
        onApply: (value) => applied.push(value),
        leaveRef,
        onGuard: (value) => guards.push(value),
        ...props,
      }),
    );
    await tick();
  });
  t.after(() => act(() => renderer.unmount()));
  return {
    renderer,
    guards,
    leaveRef,
    requestClose: () => leaveRef.current(() => closed++),
    get saves() {
      return saves;
    },
    get applied() {
      return applied;
    },
    get closed() {
      return closed;
    },
  };
}
test('a built-in emotion becomes a new unsaved preset and appends only to the chosen card', async (t) => {
  const base = createConnectedWorkspaceState().draft;
  const draft = {
    ...base, prompt: 'garden', negativePrompt: 'fog',
    characters: ['a', 'b'].map(id => ({
      id, enabled: true, prompt: 'coat', negativePrompt: 'hat', cell: { row: 2, column: 2 },
    })),
  };
  const f = await fixture(t, {}, { draft, kind: 'character', characterId: 'b' });
  const byId = id => f.renderer.root.findByProps({ 'data-testid': id });
  const copy = () => act(() => f.renderer.root.findByProps({ 'data-copy-emotion': 'sad' }).props.onClick());
  act(() => byId('library-name').props.onChange({ target: { value: 'unfinished' } }));
  copy();
  act(() => byId('library-keep-editing').props.onClick());
  assert.equal(byId('library-name').props.value, 'unfinished');
  copy();
  act(() => byId('library-discard-edit').props.onClick());
  assert.equal(byId('library-name').props.value, '슬픔');
  assert.equal(byId('library-prompt').props.value, 'sad, tears');
  assert.equal(byId('library-negative').props.value, '');
  assert.equal(byId('library-character-target').props.value, 'b');
  assert.equal(byId('library-save').props.disabled, false);
  assert.equal(f.saves, 0);
  assert.equal(f.applied.length, 0);
  act(() => byId('library-apply').props.onClick());
  const [result] = f.applied;
  assert.equal(result.prompt, 'garden');
  assert.deepEqual(result.characters[0], draft.characters[0]);
  assert.equal(result.characters[1].prompt, 'coat\nsad, tears');
  assert.equal(result.characters[1].negativePrompt, 'hat');
  assert.equal(f.saves, 0);
});

test('a main emotion copy has no source id and never updates a saved preset or auto tags', async (t) => {
  const draft = { ...createConnectedWorkspaceState().draft, prompt: 'lake', negativePrompt: 'rain', qualityTags: 'standard', ucPreset: 'light' };
  const entry = { id: '11111111-1111-1111-1111-111111111111', kind: 'main', name: '기쁨',
    prompt: 'own', negativePrompt: 'own uc', qualityTags: 'light', ucPreset: 'heavy', deleted: false };
  const saved = [];
  const f = await fixture(t, {
    read: async () => ({ ok: true, value: { revision: '1'.repeat(64), entries: [entry] } }),
    save: async (_rev, data, id) => {
      saved.push({ data, id });
      return { ok: true, value: { revision: '2'.repeat(64), entries: [entry, { ...data, id: '22222222-2222-2222-2222-222222222222', deleted: false }] } };
    },
  }, { draft, initialId: entry.id });
  const byId = id => f.renderer.root.findByProps({ 'data-testid': id });
  const copy = () => act(() => f.renderer.root.findByProps({ 'data-copy-emotion': 'happy' }).props.onClick());
  assert.equal(byId('library-prompt').props.value, 'own');
  copy();
  act(() => byId('library-apply').props.onClick());
  assert.deepEqual(f.applied[0], { ...draft, prompt: 'lake\nhappy, smile' });
  act(() => byId('library-prompt').props.onChange({ target: { value: 'custom' } }));
  await act(async () => { byId('library-save').props.onClick(); await tick(); });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, undefined);
  assert.equal(saved[0].data.prompt, 'custom');
  assert.equal(entry.prompt, 'own');
  copy();
  assert.equal(byId('library-prompt').props.value, 'happy, smile');
  assert.equal(saved.length, 1);
});

test('saving a library preset never applies it or generates; application remains an explicit separate action', async (t) => {
  const f = await fixture(t);
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-name' })
      .props.onChange({ target: { value: 'synthetic' } }),
  );
  assert.equal(f.guards.at(-1), true);
  assert.ok(
    JSON.stringify(
      f.renderer.root
        .findByProps({ 'data-testid': 'library-save-state' })
        .toJSON?.() ??
        f.renderer.root.findByProps({ 'data-testid': 'library-save-state' })
          .props.children,
    ).includes('편집 중'),
  );
  await act(async () => {
    f.renderer.root
      .findByProps({ 'data-testid': 'library-save' })
      .props.onClick();
    await tick();
  });
  assert.equal(f.saves, 1);
  assert.ok(
    JSON.stringify(
      f.renderer.root.findByProps({ 'data-testid': 'library-save-state' }).props
        .children,
    ).includes('저장됨'),
  );
  assert.equal(
    f.renderer.root
      .findAllByProps({ role: 'status' })
      .some((n) => String(n.props.children).includes('저장했습니다')),
    false,
  );
  assert.equal(f.applied.length, 0);
  assert.equal(f.guards.at(-1), false);
  assert.equal(f.renderer.root.findByProps({ 'data-testid': 'library-save' }).props.disabled, true);
  assert.equal(f.renderer.root.findByProps({ 'data-testid': 'library-name' }).props.value, 'synthetic');
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-apply' })
      .props.onClick(),
  );
  assert.equal(f.applied.length, 1);
  assert.equal(f.saves, 1);
});
test('an unnamed one-off edit can be previewed and applied without saving a preset', async (t) => {
  const f = await fixture(t);
  const byId = id => f.renderer.root.findByProps({ 'data-testid': id });
  assert.equal(byId('library-apply').props.disabled, true);
  act(() => byId('library-prompt').props.onChange({ target: { value: 'forest' } }));
  act(() => byId('library-negative').props.onChange({ target: { value: 'mist' } }));
  assert.equal(byId('library-save').props.disabled, true);
  assert.equal(byId('library-apply').props.disabled, false);
  assert.equal(f.renderer.root.findAllByType('pre')[0].children.join(''), 'forest');
  act(() => byId('library-apply').props.onClick());
  assert.equal(f.applied[0].prompt, 'forest');
  assert.equal(f.applied[0].negativePrompt, 'mist');
  assert.equal(f.saves, 0);
  assert.equal(byId('library-name').props.value, '');
  assert.equal(f.guards.at(-1), true);
});
test('a V4.5 scene can use edited V5 preset text without its auto tags or a display suffix in the name', async (t) => {
  const draft = {
    ...createConnectedWorkspaceState('v4.5').draft,
    qualityTags: 'none',
    ucPreset: 'none',
  };
  const preset = {
    id: '11111111-1111-1111-1111-111111111111',
    name: '가'.repeat(120),
    kind: 'main',
    prompt: 'forest',
    negativePrompt: 'mist',
    qualityTags: 'standard',
    ucPreset: 'heavy',
    deleted: false,
  };
  let applied;
  const f = await fixture(t, {
    read: async () => ({
      ok: true,
      value: { revision: '0'.repeat(64), entries: [preset] },
    }),
  }, {
    draft,
    initialId: preset.id,
    onApply: (value, target, use) => { applied = { value, target, use }; },
  });
  const byId = (id) => f.renderer.root.findByProps({ 'data-testid': id });
  assert.equal(byId('library-apply-presets').props.checked, false);
  act(() => byId('library-prompt').props.onChange({ target: { value: 'garden' } }));
  assert.equal(byId('library-apply').props.disabled, false);
  act(() => byId('library-apply').props.onClick());
  assert.equal(applied.target, undefined);
  assert.equal(applied.use.name, preset.name);
  assert.equal(applied.use.id, undefined);
  assert.equal(applied.value.prompt, 'garden');
  assert.equal(applied.value.negativePrompt, 'mist');
  assert.equal(applied.value.qualityTags, 'none');
  assert.equal(applied.value.ucPreset, 'none');
  assert.equal(f.saves, 0);
});
test('dirty library close asks inside the dialog and append leaves preset application unchecked', async (t) => {
  const f = await fixture(t);
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-name' })
      .props.onChange({ target: { value: 'unsaved' } }),
  );
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-mode' })
      .props.onChange({ target: { value: 'append' } }),
  );
  assert.equal(
    f.renderer.root.findByProps({ 'data-testid': 'library-apply-presets' })
      .props.checked,
    false,
  );
  act(() => f.requestClose());
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-keep-editing' })
      .props.onClick(),
  );
  assert.equal(f.closed, 0);
  act(() => f.requestClose());
  assert.equal(f.closed, 0);
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-discard-edit' })
      .props.onClick(),
  );
  assert.equal(f.closed, 1);
  assert.equal(f.saves, 0);
});
test('a library read completing after unmount does not resurrect UI state or its close guard', async () => {
  let resolve, renderer;
  const leaveRef = React.createRef();
  let closed = 0;
  const guards = [];
  await act(async () => {
    renderer = create(
      React.createElement(Library, {
        client: {
          read: () =>
            new Promise((r) => {
              resolve = r;
            }),
        },
        draft: createConnectedWorkspaceState().draft,
        kind: 'main',
        locked: false,
        onApply() {},
        leaveRef,
        onGuard: (v) => guards.push(v),
      }),
    );
  });
  act(() => leaveRef.current(() => closed++));
  assert.equal(closed, 0);
  act(() => renderer.unmount());
  assert.equal(leaveRef.current, null);
  await act(async () => {
    resolve({ ok: true, value: { revision: '0'.repeat(64), entries: [] } });
    await tick();
  });
  assert.equal(guards.at(-1), false);
});

test('a deferred trash switch captures the requested value before controlled DOM restores its checkbox', async (t) => {
  const f = await fixture(t);
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-name' })
      .props.onChange({ target: { value: 'unsaved' } }),
  );
  const target = { checked: true };
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-trash' })
      .props.onChange({ target }),
  );
  target.checked = false;
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-discard-edit' })
      .props.onClick(),
  );
  assert.equal(
    f.renderer.root.findByProps({ 'data-testid': 'library-trash' }).props
      .checked,
    true,
  );
  assert.equal(f.saves, 0);
});
test('23 positive cards show a local warning before generation and preserve every draft', () => {
  const draft = createConnectedWorkspaceState().draft;
  draft.characters = Array.from({ length: 23 }, (_, i) => ({
    id: `c${i}`,
    prompt: 'person',
    negativePrompt: '',
    enabled: true,
    cell: { row: 2, column: 2 },
  }));
  const before = structuredClone(draft);
  let renderer;
  act(() => {
    renderer = create(
      React.createElement(Characters, { draft, onChange() {} }),
    );
  });
  assert.equal(
    renderer.root.findByProps({ 'data-testid': 'character-limit-warning' })
      .props.role,
    'alert',
  );
  assert.deepEqual(draft, before);
  act(() => renderer.unmount());
});

test('failed library save retains editing state and exposes error without a saved marker or application', async (t) => {
  const f = await fixture(t, {
    save: async () => ({ ok: false, code: 'LIBRARY_IO' }),
  });
  act(() =>
    f.renderer.root
      .findByProps({ 'data-testid': 'library-name' })
      .props.onChange({ target: { value: 'unsaved synthetic' } }),
  );
  await act(async () => {
    f.renderer.root
      .findByProps({ 'data-testid': 'library-save' })
      .props.onClick();
    await tick();
  });
  assert.ok(
    f.renderer.root
      .findByProps({ 'data-testid': 'library-save-state' })
      .props.children.includes('편집 중'),
  );
  assert.ok(
    f.renderer.root.findByProps({ 'data-testid': 'library-status' }).props
      .children.length > 0,
  );
  assert.equal(
    f.renderer.root.findByProps({ 'data-testid': 'library-name' }).props.value,
    'unsaved synthetic',
  );
  assert.equal(f.applied.length, 0);
  assert.equal(f.guards.at(-1), true);
});

test('undo after targeting the new character restores add, its preview and the next actual target', async (t) => {
  const draft = createConnectedWorkspaceState().draft;
  const applied = [];
  const f = await fixture(t, {}, {
    kind: 'character',
    draft,
    onApply: (value, target) => applied.push({ value, target }),
  });
  const props = f.renderer.root.props;
  const byId = (id) => f.renderer.root.findByProps({ 'data-testid': id });
  act(() => byId('library-prompt').props.onChange({ target: { value: 'blue coat' } }));
  act(() => byId('library-apply').props.onClick());
  const first = applied[0];
  const undo = { name: '편집본', run: () => f.renderer.update(React.createElement(Library, props)) };
  act(() => f.renderer.update(React.createElement(Library, { ...props, draft: first.value, undo })));
  act(() => byId('library-character-target').props.onChange({ target: { value: first.target } }));
  assert.equal(byId('library-character-target').props.value, first.target);
  act(() => byId('library-undo').props.onClick());
  assert.equal(byId('library-character-target').props.value, '');
  assert.equal(byId('library-apply').props.disabled, false);
  assert.equal(f.renderer.root.findAllByType('pre')[0].children.join(''), 'blue coat');
  act(() => byId('library-apply').props.onClick());
  assert.equal(applied[1].value.characters.length, 1);
  assert.equal(applied[1].target, applied[1].value.characters[0].id);
  assert.notEqual(applied[1].target, first.target);
});

test('the card limit explains why add is disabled and still allows replacing a chosen character', async (t) => {
  const draft = createConnectedWorkspaceState().draft;
  draft.characters = Array.from({ length: 32 }, (_, i) => ({
    id: 'c' + i, prompt: 'original', negativePrompt: '', enabled: false, cell: { row: 2, column: 2 },
  }));
  const f = await fixture(t, {}, { kind: 'character', draft });
  const byId = (id) => f.renderer.root.findByProps({ 'data-testid': id });
  const hasLimitHint = () => f.renderer.root.findAllByProps({ role: 'status' })
    .some((node) => node.children.join('').includes('32개'));
  act(() => byId('library-prompt').props.onChange({ target: { value: 'new' } }));
  assert.equal(byId('library-apply').props.disabled, true);
  assert.ok(hasLimitHint());
  act(() => byId('library-character-target').props.onChange({ target: { value: 'c23' } }));
  assert.equal(hasLimitHint(), false);
  assert.equal(byId('library-apply').props.disabled, false);
  act(() => byId('library-apply').props.onClick());
  assert.equal(f.applied[0].characters.length, 32);
  assert.equal(f.applied[0].characters[23].prompt, 'new');
});

test('selecting a saved character preset opens application options and keeps the requested character as the target', async (t) => {
  const draft = createConnectedWorkspaceState().draft;
  draft.characters = ['left', 'right'].map((id) => ({
    id,
    enabled: true,
    prompt: id,
    negativePrompt: '',
    cell: { row: 2, column: 2 },
  }));
  const entry = {
    id: '11111111-1111-1111-1111-111111111111',
    kind: 'character',
    name: 'Blue coat',
    prompt: 'blue coat',
    negativePrompt: 'hat',
    deleted: false,
  };
  const f = await fixture(
    t,
    {
      read: async () => ({
        ok: true,
        value: { revision: '0'.repeat(64), entries: [entry] },
      }),
    },
    { kind: 'character', characterId: 'right', draft },
  );
  const byId = (name) => f.renderer.root.findByProps({ 'data-testid': name });
  act(() =>
    f.renderer.root
      .findByProps({ 'aria-label': '프리셋 검색' })
      .props.onChange({ target: { value: '  bLuE  ' } }),
  );
  act(() =>
    f.renderer.root
      .findByProps({ 'data-library-entry': entry.id })
      .props.onClick(),
  );
  assert.equal(f.applied.length, 0);
  assert.equal(f.saves, 0);
  assert.equal(byId('library-character-target').props.value, 'right');
  assert.equal(byId('library-save').props.disabled, true);
  assert.equal(byId('library-prompt').props.value, 'blue coat');
  act(() => byId('library-apply').props.onClick());
  assert.deepEqual(
    f.applied[0].characters.map((c) => [c.id, c.prompt]),
    [
      ['left', 'left'],
      ['right', 'blue coat'],
    ],
  );
  assert.deepEqual(
    draft.characters.map((c) => c.prompt),
    ['left', 'right'],
  );
  act(() =>
    byId('library-name').props.onChange({ target: { value: 'New name' } }),
  );
  assert.equal(byId('library-save').props.disabled, false);
  assert.equal(byId('library-apply').props.disabled, false);
  act(() => byId('library-kind-character').props.onClick());
  assert.equal(f.renderer.root.findAllByProps({role:'alert'}).length, 0);
  act(() => byId('library-kind-main').props.onClick());
  assert.equal(byId('library-name').props.value, 'New name');
  act(() => byId('library-keep-editing').props.onClick());
  assert.equal(byId('library-kind-character').props['aria-pressed'], true);
  act(() => byId('library-kind-main').props.onClick());
  act(() => byId('library-discard-edit').props.onClick());
  assert.equal(byId('library-kind-main').props['aria-pressed'], true);
  assert.equal(byId('library-name').props.value, '');
  assert.equal(f.saves, 0);
  assert.equal(f.applied.length, 1);
});
