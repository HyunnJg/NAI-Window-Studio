const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const History =
  require('../renderer/componenets/ConnectedImageHistory').default;
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function gallery(t) {
  const images = ['one', 'two', 'other-scene', 'unpicked'].map((id, i) => ({
    id,
    origin: 'v3-pick',
    sceneId: i === 2 ? 's2' : 's1',
    filename: `cut-${i + 1}.png`,
    sourceScene: '이전 씬',
  }));
  let picked = images.slice(0, 3).map((image) => image.id);
  const calls = [],
    replies = [];
  const props = {
    client: {},
    projectId: 'p1',
    revision: 'r1',
    selected: 'two',
    selectedURL: '',
    onSelect() {},
    images,
    scenes: [
      { id: 's1', name: '기쁨' },
      { id: 's2', name: '슬픔' },
    ],
    projects: {
      resultPicks: async () => ({ ok: true, value: picked }),
      setResultPicks: async (_p, _r, ids, enabled) => {
        picked = enabled
          ? [...new Set([...picked, ...ids])]
          : picked.filter((id) => !ids.includes(id));
        return { ok: true, value: picked };
      },
      exportResults: async (...args) => {
        calls.push(args);
        return replies.shift() ?? { ok: true, value: true };
      },
    },
  };
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(History, props), {
      createNodeMock: () => ({ showModal() {}, close() {} }),
    });
    await tick();
  });
  t.after(() => act(() => renderer.unmount()));
  const byId = (id) => renderer.root.findByProps({ 'data-testid': id });
  const click = (id) =>
    act(async () => {
      await byId(id).props.onClick({ currentTarget: { closest: () => null } });
      await tick();
    });
  const change = (id, value) =>
    act(() => byId(id).props.onChange({ target: { value } }));
  const enterSelect = () =>
    act(() =>
      renderer.root
        .findByProps({ 'aria-label': '결과 목록 작업' })
        .findByProps({ 'aria-pressed': false })
        .props.onClick(),
    );
  const filter = (id) =>
    act(() =>
      renderer.root
        .findByProps({ 'aria-label': '선별할 씬' })
        .props.onChange({ target: { value: id } }),
    );
  const rerender = async (extra) => {
    await act(async () => {
      Object.assign(props, extra);
      renderer.update(React.createElement(History, props));
      await tick();
    });
  };
  return {
    renderer,
    props,
    calls,
    replies,
    byId,
    click,
    change,
    enterSelect,
    filter,
    rerender,
  };
}

test('direct ZIP defaults to picks, preserves the rule on cancel and never changes the current PNG or picks', async (t) => {
  const g = await gallery(t);
  await g.rerender({ currentSceneId: 's2', exportNameSource: { images: g.props.images, scenes: g.props.scenes } });
  await g.click('gallery-zip');
  const dialog = () => g.byId('result-zip');
  const rule = () => dialog().findByType('select');
  assert.equal(g.byId('zip-picked').props.checked, true);
  assert.match(g.byId('zip-save').children.join(''), /3장/);
  const previous = rule().props.value;
  const setRule = value => act(() => rule().props.onChange({target: {value}}));
  try {
    setRule('scene');
    g.change('zip-scene', 'scene');
    assert.match(g.byId('zip-save').children.join(''), /1장/);
    g.replies.push({ok:true, value:false});
    await g.click('zip-save');
    assert.deepEqual(g.calls.pop(), ['p1', ['other-scene'], { format:'zip', rule:'scene' }]);
    assert.equal(g.byId('zip-scene').props.checked, true);
    g.change('zip-all', 'all');
    assert.equal(rule().props.value, 'scene');
    await g.click('zip-save');
    assert.deepEqual(g.calls.pop(), ['p1', g.props.images.map(i=>i.id), {format:'zip', rule:'scene'}]);
    await g.click('gallery-zip');
    assert.equal(g.byId('zip-picked').props.checked, true);
  } finally {
    setRule(previous);
  }
  await g.click('zip-close');
  await g.click('gallery-save');
  assert.deepEqual(g.calls.pop(), ['p1', ['two']]);
  await g.click('gallery-zip');
  await g.click('zip-assets');
  assert.equal(g.renderer.root.findAllByType('tr').length, 4);
  assert.equal(g.renderer.root.findAllByProps({ 'data-testid': 'result-zip' }).length, 0);
});

test('empty scopes cannot export, no picks defaults to all and a different project closes the dialog', async (t) => {
  const g = await gallery(t);
  await g.rerender({ projects: { ...g.props.projects, resultPicks: async () => ({ok:true, value:[]}) }, currentSceneId: 'empty' });
  await g.click('gallery-zip');
  assert.equal(g.byId('zip-picked').props.disabled, true);
  assert.equal(g.byId('zip-all').props.checked, true);
  assert.equal(g.byId('zip-scene').props.disabled, true);
  assert.equal(g.byId('zip-assets').props.disabled, true);
  await g.rerender({projectId:'next', images:[], selected:'', queueSceneIds:['empty']});
  assert.equal(g.renderer.root.findAllByProps({ 'data-testid': 'result-zip' }).length, 0);
  assert.equal(g.byId('gallery-zip').props.disabled, true);
  assert.equal(g.byId('gallery-save').props.disabled, true);
  assert.deepEqual(g.calls, []);
});

test('filtered ZIP shows its count, locks naming while saving and never expands an emptied range', async (t) => {
  const g = await gallery(t);
  g.enterSelect();
  g.filter('s1');
  assert.match(g.byId('gallery-zip').children.join(''), /선별 2장/);
  await g.click('gallery-zip');
  let finish;
  g.replies.push(new Promise(resolve => { finish = resolve; }));
  act(() => { g.byId('zip-save').props.onClick(); });
  assert.equal(g.byId('result-zip').findByType('select').props.disabled, true);
  await act(async () => { finish({ok:true, value:false}); await tick(); });
  assert.equal(g.byId('result-zip').findByType('select').props.disabled, false);
  await g.rerender({images: g.props.images.slice(2)});
  assert.equal(g.byId('zip-picked').props.checked, true);
  assert.equal(g.byId('zip-save').props.disabled, true);
});

test('unavailable picks explain only that range and leave the other ZIP options usable', async (t) => {
  const g = await gallery(t);
  await g.rerender({ projects: { ...g.props.projects, resultPicks: async () => ({ok:false, code:'PROJECT_IO'}) } });
  await g.click('gallery-zip');
  assert.match(g.byId('zip-picked').parent.findByType('small').children.join(''), /선별 기록/);
  assert.equal(g.byId('result-zip').findAllByProps({ role: 'alert' }).length, 0);
  assert.equal(g.byId('zip-all').props.checked, true);
  assert.equal(g.byId('zip-save').props.disabled, false);
});

test('picker shortcuts affect only visible picks, not hidden scenes, files or comparison candidates', async t => {
  const g = await gallery(t);
  const writes = [];
  const save = g.props.projects.setResultPicks;
  g.props.projects.setResultPicks = async (...args) => {
    writes.push(args.slice(2));
    return save(...args);
  };
  g.enterSelect();
  g.filter('s1');
  await g.click('image-picker-open');
  const picker = () => g.renderer.root.findByProps({ 'aria-label': '이미지 선별기' });
  const selectAll = async (isComposing = false) => {
    let prevented = false;
    await act(async () => {
      picker().props.onKeyDown({
        nativeEvent: { isComposing }, key: 'ㅁ', code: 'KeyA', ctrlKey: true,
        preventDefault() { prevented = true; },
      });
      await tick();
    });
    return prevented;
  };
  assert.equal(await selectAll(true), false);
  assert.equal(await selectAll(), true);
  assert.deepEqual(writes, [[['unpicked'], true]]);
  assert.equal(await selectAll(), true);
  assert.equal(writes.length, 1);
  const button = text => picker().findAllByType('button').find(b => b.children.includes(text));
  const undo = () => picker().findAllByProps({ 'data-testid': 'undo-pick-all' })[0];
  assert.ok(undo());
  await act(async () => { undo().props.onClick(); await tick(); });
  assert.deepEqual(writes[1], [['unpicked'], false]);
  assert.equal(undo(), undefined);
  await selectAll();
  act(() => button('두 컷 비교').props.onClick());
  assert.equal(undo(), undefined);
  assert.equal(await selectAll(), false);
  assert.equal(writes.length, 3);
  act(() => button('닫기').props.onClick());
  g.filter('');
  await g.click('gallery-zip');
  await g.click('zip-save');
  assert.deepEqual(g.calls.pop()[1], ['one', 'two', 'other-scene', 'unpicked']);
});

test('newly saved picks leave cleanup, while deliberately targeted older picks stay', async t => {
  const g = await gallery(t);
  const moved = [];
  await g.rerender({onBatch: async ids => { moved.push(ids); }});
  await g.click('open-result-batch');
  const dialog = () => g.renderer.root.findByType('dialog');
  const card = id => dialog().findByProps({'data-image-id': id});
  const toggle = id => act(async () => { card(id).props.onClick({detail:1}); await tick(); });
  await g.click('batch-unpicked');
  await toggle('one');
  act(() => dialog().findByType('nav').findAllByType('button')[0].props.onClick());
  await toggle('unpicked');
  await g.click('picker-organize');
  assert.equal(card('unpicked').props['aria-pressed'], false);
  assert.equal(card('one').props['aria-pressed'], true);
  await g.click('apply-result-batch');
  assert.deepEqual(moved, [['one']]);
});

test('filter ZIP exports exactly the displayed scene in project order, independent of edit scene and cleanup', async t => {
  const g = await gallery(t);
  await g.rerender({ currentSceneId: 's2', onBatch: async () => {} });
  g.enterSelect();
  g.filter('s1');
  await g.click('open-result-batch');
  await g.click('batch-unpicked');
  await g.click('picker-zip');
  assert.equal(g.byId('zip-picked').props.checked, true);
  assert.equal(g.byId('result-zip').findAllByProps({value:'filtered'}).length, 1);
  g.change('zip-filtered', 'filtered');
  await g.click('zip-save');
  assert.deepEqual(g.calls.pop()[1], ['one', 'two', 'unpicked']);
});

test('a scene without picks defaults to its filter, never the whole project or an expanded empty range', async t => {
  const g = await gallery(t);
  await g.rerender({projects: {...g.props.projects, resultPicks: async () => ({ok:true, value:['one']})}});
  g.enterSelect();
  g.filter('s2');
  await g.click('gallery-zip');
  assert.equal(g.byId('zip-all').props.checked, false);
  assert.equal(g.byId('zip-filtered').props.checked, true);
  await g.rerender({images:g.props.images.filter(i=>i.id!=='other-scene')});
  assert.equal(g.byId('zip-save').props.disabled, true);
  assert.equal(g.byId('zip-all').props.checked, false);
});

test('picked-only view never offers hidden cuts as the filtered range', async t => {
  const g = await gallery(t);
  g.enterSelect();
  g.filter('s1');
  act(() => g.renderer.root.findByProps({id:'gallery-only-picked'}).props.onChange({target:{checked:true}}));
  await g.click('gallery-zip');
  assert.equal(g.byId('result-zip').findAllByProps({value:'filtered'}).length, 0);
  await g.click('zip-save');
  assert.deepEqual(g.calls.pop()[1], ['one','two']);
});

test('cleanup waits for picks before ZIP and retries failed reads without losing targets', async t => {
  const g = await gallery(t);
  let finish;
  await g.rerender({
    onBatch: async () => {}, onRemove: async () => {},
    projects: { ...g.props.projects, resultPicks: () => new Promise(resolve => { finish = resolve; }) },
  });
  const reply = value => act(async () => { finish(value); await tick(); });
  await g.click('open-result-batch');
  assert.ok(g.byId('picker-zip').props.disabled);
  await reply({ ok: false, code: 'PROJECT_IO' });
  assert.ok(!g.byId('picker-zip').props.disabled);
  await g.click('batch-invert');
  assert.ok(g.byId('batch-remove').props.disabled);
  assert.ok(g.byId('batch-unpicked').props.disabled);
  await g.click('picker-reload-picks');
  assert.ok(g.byId('picker-zip').props.disabled);
  await reply({ ok: true, value: ['one'] });
  assert.ok(!g.byId('batch-remove').props.disabled);
  assert.ok(!g.byId('batch-unpicked').props.disabled);
  assert.ok(!g.byId('picker-zip').props.disabled);
  await g.click('picker-zip');
  assert.equal(g.byId('zip-picked').props.checked, true);
  await g.click('zip-save');
  assert.deepEqual(g.calls.pop()[1], ['one']);
});

test('undo in cleanup restores only the targets before Ctrl+A and expires on toolbar changes', async t => {
  const g = await gallery(t);
  await g.rerender({onBatch: async () => {}});
  await g.click('open-result-batch');
  const picker = () => g.renderer.root.findByType('dialog');
  const all = () => act(() => picker().props.onKeyDown({
    nativeEvent: {}, key: 'a', ctrlKey: true, preventDefault() {},
  }));
  const targets = () => picker().findAllByType('button')
    .filter(b => b.props['data-image-id'] && b.props['aria-pressed']).map(b => b.props['data-image-id']);
  await g.click('batch-unpicked');
  assert.deepEqual(targets(), ['unpicked']);
  all();
  assert.equal(targets().length, 4);
  await g.click('undo-batch-all');
  assert.deepEqual(targets(), ['unpicked']);
  all();
  await g.click('batch-invert');
  await g.click('batch-invert');
  assert.equal(targets().length, 4);
  assert.equal(picker().findAllByProps({'data-testid': 'undo-batch-all'}).length, 0);
  assert.deepEqual((await g.props.projects.resultPicks()).value, ['one','two','other-scene']);
});

test('both picker entries share filters, preserve picks and never export temporary cleanup targets', async t => {
  const g = await gallery(t);
  const moved = [];
  await g.rerender({onBatch: async targets => { moved.push(targets); }});
  g.enterSelect();
  g.filter('s1');
  await g.click('open-result-batch');
  const dialog = () => g.renderer.root.findByProps({ 'aria-label': '이미지 선별기' });
  const card = id => dialog().findByProps({ 'data-image-id': id });
  const switchTo = name => act(() => dialog().findAllByType('button')
    .find(b => b.children.includes(name)).props.onClick());
  const toggle = id => act(async () => { card(id).props.onClick({detail:1}); await tick(); });
  assert.equal(dialog().findAllByProps({'data-image-id':'other-scene'}).length, 0);
  assert.equal(card('one').findAllByProps({className:'picker-kept'}).length, 1);
  await toggle('unpicked');
  assert.equal(card('unpicked').props['aria-pressed'], true);
  await g.click('picker-zip');
  await g.click('zip-save');
  assert.deepEqual(g.calls.pop()[1], ['one','two']);
  assert.equal(card('unpicked').props['aria-pressed'], true);
  switchTo('여러 장 선별');
  assert.equal(card('unpicked').props['aria-pressed'], false);
  switchTo('두 컷 비교');
  await toggle('one');
  await toggle('two');
  await toggle('two');
  await g.click('picker-organize');
  assert.equal(card('two').findAllByProps({className:'picker-kept'}).length, 0);
  assert.equal(card('unpicked').props['aria-pressed'], true);
  await g.click('apply-result-batch');
  assert.deepEqual(moved, [['unpicked']]);
  assert.equal(card('unpicked').props['aria-pressed'], false);
  switchTo('닫기');
  await g.click('image-picker-open');
  await g.click('picker-organize');
  assert.equal(card('one').props['aria-pressed'], false);
  assert.equal(card('one').findAllByProps({className:'picker-kept'}).length, 1);
  await g.click('picker-zip');
  await g.click('zip-save');
  assert.deepEqual(g.calls.pop()[1], ['one']);
});

test('large grid and two-cut comparison share the picks exported by the sidebar', async (t) => {
  const g = await gallery(t);
  await g.click('image-picker-open');
  const picker = () => g.renderer.root.findByProps({ 'aria-label': '이미지 선별기' });
  const card = (id) => picker().findByProps({ 'data-image-id': id });
  const toggle = (id) => act(async () => { card(id).props.onClick({ detail: 1 }); await tick(); });
  const button = (text) => picker().findAllByType('button').find(b => b.children.includes(text));
  await toggle('unpicked');
  act(() => button('두 컷 비교').props.onClick());
  await toggle('one');
  await toggle('two');
  assert.equal(picker().findByProps({ className: 'image-picker-pair' }).findAllByType('button').length, 2);
  assert.equal(card('one').props['aria-pressed'], true);
  await toggle('one');
  act(() => button('닫기').props.onClick());
  // Returning from the picker preserves the initial single-result save mode.
  await g.click('gallery-save');
  assert.deepEqual(g.calls.pop(), ['p1', ['two']]);
  await g.click('gallery-zip');
  await g.click('zip-save');
  assert.deepEqual(g.calls.pop(), ['p1', ['two', 'other-scene', 'unpicked'], {format:'zip', rule:'default'}]);
});

test('game ZIP is optional; editable filenames use only picked cuts in the current scene', async (t) => {
  const g = await gallery(t);
  assert.equal(
    g.renderer.root.findAllByProps({ 'data-testid': 'gallery-game-assets' })
      .length,
    0,
  );
  await g.click('gallery-save');
  assert.deepEqual(g.calls.shift(), ['p1', ['two']]);
  g.enterSelect();
  g.filter('s1');
  await g.click('gallery-zip');
  await g.click('zip-save');
  assert.deepEqual(g.calls.shift(), ['p1', ['one', 'two'], {format:'zip', rule:'default'}]);
  await g.click('gallery-game-assets');
  assert.equal(g.renderer.root.findAllByType('tr').length, 3);
  assert.equal(g.byId('game-asset-save').props.disabled, true);
  g.change('game-asset-character-1', 'Alice');
  g.change('game-asset-bulk-character', 'Mina');
  await g.click('game-asset-fill-character');
  assert.equal(g.byId('game-asset-character-1').props.value, 'Alice');
  assert.equal(g.byId('game-asset-character-2').props.value, 'Mina');
  g.change('game-asset-character-1', 'Mina');
  g.change('game-asset-variant-2', '1');
  assert.match(JSON.stringify(g.renderer.toJSON()), /중복/);
  await g.click('game-asset-save');
  assert.equal(g.calls.length, 0);
  g.change('game-asset-variant-2', '2');
  g.change('game-asset-expression-2', 'happy');
  assert.equal(
    g.byId('game-asset-filename-2').children[0],
    'Mina_happy_02.png',
  );
  g.replies.push({ ok: true, value: false }, { ok: false, code: 'PROJECT_IO' });
  await g.click('game-asset-save');
  assert.ok(g.byId('game-asset-editor'));
  assert.equal(g.byId('game-asset-expression-2').props.value, 'happy');
  await g.click('game-asset-save');
  assert.match(JSON.stringify(g.renderer.toJSON()), /저장 위치/);
  assert.equal(g.byId('game-asset-expression-2').props.value, 'happy');
  await g.click('game-asset-save');
  assert.equal(
    g.renderer.root.findAllByProps({ 'data-testid': 'game-asset-editor' })
      .length,
    0,
  );
  assert.deepEqual(g.calls.at(-1), [
    'p1',
    ['one', 'two'],
    {
      format: 'game-assets',
      rows: [
        {
          imageId: 'one',
          characterId: 'Mina',
          expressionId: '기쁨',
          variant: 1,
        },
        {
          imageId: 'two',
          characterId: 'Mina',
          expressionId: 'happy',
          variant: 2,
        },
      ],
    },
  ]);
});

test('expression language changes only suggestions and preserves manual edits through cancel and export', async (t) => {
  const g = await gallery(t);
  g.enterSelect();
  await g.click('gallery-game-assets');
  g.change('game-asset-bulk-character', 'Danbi');
  await g.click('game-asset-fill-character');
  g.change('game-asset-expression-1', '기쁨');
  g.change('game-asset-expression-3', '');
  g.change('game-asset-expression-language', 'en');
  assert.equal(
    g.byId('game-asset-filename-1').children[0],
    'Danbi_기쁨_01.png',
  );
  assert.equal(
    g.byId('game-asset-filename-2').children[0],
    'Danbi_happy_02.png',
  );
  assert.equal(g.byId('game-asset-expression-3').props.value, '');
  assert.equal(g.byId('game-asset-save').props.disabled, true);
  g.change('game-asset-expression-3', 'custom');
  g.change('game-asset-expression-language', 'ko');
  assert.equal(g.byId('game-asset-expression-2').props.value, '기쁨');
  g.change('game-asset-expression-language', 'en');
  g.replies.push({ ok: true, value: false });
  await g.click('game-asset-save');
  assert.equal(g.byId('game-asset-expression-language').props.value, 'en');
  await g.click('game-asset-save');
  assert.deepEqual(
    g.calls.at(-1)[2].rows.map((row) => row.expressionId),
    ['기쁨', 'happy', 'custom'],
  );
});

test('target check follows edited export IDs and survives a cancelled save', async (t) => {
  const g = await gallery(t);
  g.enterSelect();
  await g.click('gallery-game-assets');
  g.change('game-asset-bulk-character', 'Mina');
  await g.click('game-asset-fill-character');
  const label = g.renderer.root
    .findAllByType('label')
    .find((node) => node.children.includes('분노'));
  act(() =>
    label.findByType('input').props.onChange({ target: { checked: true } }),
  );
  const summary = () =>
    g.renderer.root.findByProps({ 'aria-label': '인물별 빠진 목표 표정' });
  assert.ok(
    summary().findByType('li').children.join('').includes('누락: 분노'),
  );
  g.change('game-asset-expression-2', 'angry');
  assert.ok(summary().findByType('li').children.join('').includes('모두 포함'));
  g.replies.push({ ok: true, value: false });
  await g.click('game-asset-save');
  assert.deepEqual(g.calls[0][2].expectedEmotions, ['분노']);
  assert.equal(label.findByType('input').props.checked, true);
  act(() =>
    label.findByType('input').props.onChange({ target: { checked: false } }),
  );
  await g.click('game-asset-save');
  assert.equal(Object.hasOwn(g.calls[1][2], 'expectedEmotions'), false);
});

test('returning with a new picked cut retains names and targets only in the open project', async (t) => {
  const g = await gallery(t);
  g.enterSelect();
  g.filter('s1');
  await g.click('gallery-game-assets');
  g.change('game-asset-bulk-character', 'Mina');
  await g.click('game-asset-fill-character');
  g.change('game-asset-expression-language', 'en');
  g.change('game-asset-expression-1', 'custom');
  g.change('game-asset-variant-1', '7');
  const target = () => g.renderer.root.findAllByType('label')
    .find(node => node.children.includes('분노')).findByType('input');
  act(() => target().props.onChange({ target: { checked: true } }));
  const names = () => g.renderer.root.findAllByType('td')
    .filter(node => node.props['data-testid']?.startsWith('game-asset-filename-'))
    .map(node => node.children[0]);
  const before = names();
  assert.deepEqual(before, ['Mina_custom_07.png', 'Mina_happy_02.png']);
  await g.click('game-asset-close');
  const extra = { ...g.props.images[0], id: 'new-cut' };
  await g.rerender({ images: [...g.props.images, extra], revision: 'r2' });
  const toggle = id => act(async () => {
    g.renderer.root.findByProps({ 'data-image-id': id }).props.onClick({ detail: 0 });
    await tick();
  });
  await toggle(extra.id);
  await g.click('gallery-game-assets');
  assert.deepEqual(names().slice(0, 2), before);
  assert.equal(target().props.checked, true);
  assert.equal(g.byId('game-asset-expression-language').props.value, 'en');
  g.change('game-asset-character-3', 'Mina');
  g.change('game-asset-expression-3', 'angry');
  await g.click('game-asset-save');
  const [, ids, options] = g.calls.at(-1);
  assert.deepEqual(ids, ['one', 'two', extra.id]);
  assert.deepEqual(options.expectedEmotions, ['분노']);
  assert.deepEqual(options.rows.map(require('../gameAssetExport').gameAssetFilename),
    [...before, 'Mina_angry_03.png']);
  await toggle('one');
  await g.click('gallery-game-assets');
  assert.deepEqual(names(), ['Mina_happy_02.png', 'Mina_angry_03.png']);
  await g.click('game-asset-close');
  await g.rerender({ projectId: 'p2' });
  await g.click('gallery-game-assets');
  assert.equal(g.byId('game-asset-character-1').props.value, '');
  assert.equal(g.byId('game-asset-expression-language').props.value, 'ko');
  assert.equal(target().props.checked, false);
});

test('missing cuts use reviewed presets, keep export aliases and generate only missing pairs', async (t) => {
  const g = await gallery(t);
  let recipe;
  const actor = (id, name) => ({ id, name, kind: 'character', prompt: id, negativePrompt: '', deleted: false });
  const presets = [actor('mina', 'Mina'), actor('other', 'Other'), { ...actor('old', 'Hero'), deleted: true }];
  const { createConnectedWorkspaceState } = require('../renderer/generation/connectedDraft');
  const base = createConnectedWorkspaceState('v5').scenes[0];
  await g.rerender({ recipeBase: { label: '정원 (씬 1)', draft: base.draft }, presets, onDraft: value => { recipe = value; } });
  g.enterSelect();
  await g.click('gallery-game-assets');
  ['Mina', 'Mina', 'Hero'].forEach((id, i) => g.change('game-asset-character-' + (i + 1), id));
  for (const name of ['기쁨', '슬픔']) {
    const checkbox = g.renderer.root.findAllByType('label').find(node => node.children.includes(name)).findByType('input');
    act(() => checkbox.props.onChange({ target: { checked: true } }));
  }
  const button = () => g.byId('copy-missing-recipe');
  const source = () => g.renderer.root.findByProps({ className: 'recipe-source-summary' });
  assert.equal(source().findByType('strong').children[0], '정원 (씬 1)');
  const edited = { label: '정원 (씬 3)', draft: { ...base.draft, resolution: '640x896',
    model: 'nai-diffusion-5-curated', reference: { id: 'a' }, additionalReferences: [{ id: 'b' }] } };
  await g.rerender({ recipeBase: edited });
  assert.equal(source().findByType('strong').children[0], '정원 (씬 3)');
  assert.match(source().children.filter(c => typeof c === 'string').join(''), /V5 Curated · 640×896 · 씬 참조 2장/);
  act(() => g.renderer.root.findByProps({ className: 'missing-expression-draft' })
    .props.onToggle({ currentTarget: { open: true } }));
  assert.equal(button().props.disabled, true);
  const select = g.renderer.root.findAllByType('label').find(label => label.children.includes('Hero')).findByType('select');
  act(() => select.props.onChange({ target: { value: 'other' } }));
  assert.equal(button().props.disabled, false);
  await g.click('copy-missing-recipe');
  assert.equal(button().props.disabled, true);
  assert.deepEqual(g.calls, []);
  const { buildRecipeScenes } = require('../renderer/generation/sceneRecipe');
  const scenes = buildRecipeScenes(recipe, base, presets, 2, require('node:crypto').randomUUID);
  assert.deepEqual(scenes.map(s => [s.name, s.draft.characters[0].prompt]), [
    ['보충 촬영 · Mina · 슬픔', 'mina\n\nsad, tears'],
    ['보충 촬영 · Hero · 기쁨', 'other\n\nhappy, smile'],
  ]);
  const { initialGameAssetRows, missingGameAssetEmotions } = require('../gameAssetExport');
  const newRows = initialGameAssetRows(
    scenes.map((scene, i) => ({ id: 'result-' + i, sceneId: scene.id, draft: scene.draft })),
    scenes,
  );
  const picked = [{ characterId: 'Mina', expressionId: 'happy' }, { characterId: 'Hero', expressionId: '슬픔' }];
  const check = () => missingGameAssetEmotions(picked, ['기쁨', '슬픔']).map(row => row.missing);
  assert.deepEqual(check(), [['슬픔'], ['기쁨']]);
  picked.push(newRows[0]);
  assert.deepEqual(check(), [[], ['기쁨']]);
  picked.push(newRows[1]);
  assert.deepEqual(check(), [[], []]);
});

test('case-only character differences are advisory and retain the entered IDs on save', async (t) => {
  const g = await gallery(t);
  g.enterSelect();
  await g.click('gallery-game-assets');
  g.change('game-asset-bulk-character', 'Mina');
  await g.click('game-asset-fill-character');
  const warnings = () => JSON.stringify(g.renderer.toJSON()).includes('각각 집계됩니다');
  assert.equal(warnings(), false);
  g.change('game-asset-character-2', 'mina');
  assert.equal(warnings(), true);
  g.change('game-asset-character-2', 'Mina');
  assert.equal(warnings(), false);
  g.change('game-asset-character-2', 'mina');
  assert.equal(g.byId('game-asset-save').props.disabled, false);
  await g.click('game-asset-save');
  assert.deepEqual(g.calls[0][2].rows.map((row) => row.characterId), ['Mina', 'mina', 'Mina']);
});

test('changed picks, visible images, scene filters or projects cannot retarget an open editor', async (t) => {
  const g = await gallery(t);
  g.enterSelect();
  g.filter('s1');
  await g.click('gallery-game-assets');
  g.change('game-asset-bulk-character', 'Mina');
  await g.click('game-asset-fill-character');
  g.filter('s2');
  assert.equal(g.byId('game-asset-save').props.disabled, true);
  await g.click('game-asset-save');
  assert.equal(g.calls.length, 0);
  g.filter('s1');
  await act(async () => {
    g.renderer.root
      .findByProps({ 'data-image-id': 'two' })
      .props.onClick({ detail: 0 });
    await tick();
  });
  assert.equal(g.byId('game-asset-save').props.disabled, true);
  await g.click('game-asset-close');
  await g.click('gallery-game-assets');
  g.change('game-asset-character-1', 'Mina');
  assert.equal(g.byId('game-asset-save').props.disabled, false);
  await g.rerender({
    images: g.props.images.filter((image) => image.id !== 'one'),
  });
  assert.equal(g.byId('game-asset-save').props.disabled, true);
  await g.click('game-asset-save');
  assert.equal(g.calls.length, 0);
  await g.rerender({ projectId: 'p2' });
  assert.equal(
    g.renderer.root.findAllByProps({ 'data-testid': 'game-asset-editor' })
      .length,
    0,
  );
});

test('row previews load on demand, reuse the selected canvas and ignore superseded reads', async (t) => {
  const g = await gallery(t);
  const reads = [];
  const images = g.props.images.map((image) => ({
    ...image,
    origin: undefined,
    seed: 7,
    draft: { characters: [] },
  }));
  await g.rerender({
    images,
    canvasReady: true,
    selected: 'two',
    selectedURL: 'blob:existing-canvas',
    client: {
      image: (project, id) =>
        new Promise((resolve) => reads.push({ project, id, resolve })),
    },
  });
  g.enterSelect();
  g.filter('s1');
  await g.click('gallery-game-assets');
  g.change('game-asset-character-1', 'Mina');
  assert.equal(reads.length, 0);
  await g.click('game-asset-preview-1');
  assert.deepEqual([reads[0].project, reads[0].id], ['p1', 'one']);
  await g.click('game-asset-preview-2');
  assert.equal(
    g.byId('game-asset-preview-image').props.src,
    'blob:existing-canvas',
  );
  await act(async () => {
    reads[0].resolve({ ok: true, value: Uint8Array.of(1) });
    await tick();
  });
  assert.equal(
    g.byId('game-asset-preview-image').props['data-asset-id'],
    'two',
  );
  assert.equal(reads.length, 1);
  await g.click('game-asset-preview-1');
  await act(async () => {
    reads[1].resolve({ ok: true, value: Uint8Array.of(8, 7) });
    await tick();
  });
  const url = g.byId('game-asset-preview-image').props.src;
  assert.deepEqual(
    new Uint8Array(await (await fetch(url)).arrayBuffer()),
    Uint8Array.of(8, 7),
  );
  await g.click('game-asset-preview-1');
  await assert.rejects(() => fetch(url));
  await g.click('game-asset-preview-1');
  await act(async () => {
    reads[2].resolve({ ok: false, code: 'PROJECT_NOT_FOUND' });
    await tick();
  });
  assert.match(
    JSON.stringify(g.renderer.toJSON()),
    /미리보기를 열 수 없습니다/,
  );
  assert.equal(g.byId('game-asset-character-1').props.value, 'Mina');
  assert.equal(
    g.renderer.root.findAllByProps({
      'data-testid': 'game-asset-preview-image',
    }).length,
    0,
  );
  assert.equal(g.calls.length, 0);
});
