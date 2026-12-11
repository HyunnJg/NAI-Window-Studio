const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const ResultBatchPicker = require('../renderer/componenets/WorkspaceImagePicker').default;

function openPicker(t, overrides = {}) {
  const calls = [];
  const props = {
    images: ['c', 'b', 'a'].map(id => ({ id })),
    revision: 'r1',
    picks: new Set(['b', 'outside']),
    opener: { closest: () => null },
    restore: false,
    locked: false,
    onClose: () => calls.push('close'),
    onApply: async ids => { calls.push(['apply', ids]); },
    onRemove: async ids => { calls.push(['remove', ids]); },
    renderCard: ({ id }, marked, choose, disabled) =>
      React.createElement('button', {
        key: id, 'data-id': id, 'aria-pressed': marked, onClick: choose, disabled,
      }),
    ...overrides,
  };
  const render = () => React.createElement(ResultBatchPicker, props);
  let view;
  act(() => { view = create(render()); });
  t.after(() => act(() => view.unmount()));
  const button = label => view.root.findAllByType('button').find(b => b.children.join('') === label);
  const click = async label => {
    const target = button(label);
    assert.ok(target && !target.props.disabled, label);
    await act(async () => { await target.props.onClick(); });
  };
  return {
    calls, button, click,
    update: patch => act(() => { Object.assign(props, patch); view.update(render()); }),
    text: () => view.root.findAllByType('p').map(p =>
      p.children.map(child => typeof child === 'string' ? child : child.children.join('')).join('')
    ).join(' '),
    marked: () => view.root.findAllByProps({ 'aria-pressed': true }).map(card => card.props['data-id']),
  };
}

test('batch selection stays within the displayed cuts and removal requires a separate confirmation', async t => {
  const p = openPicker(t);
  await p.click('전체 선택');
  assert.deepEqual(p.marked(), ['c', 'b', 'a']);
  await p.click('선택 해제');
  await p.click('미선별 컷 선택 (2장)');
  assert.deepEqual(p.marked(), ['c', 'a']);
  await p.click('선택 반전');
  assert.deepEqual(p.marked(), ['b']);
  await p.click('선택 영구 삭제');
  assert.match(p.text(), /1장.*선별 1장/);
  assert.match(p.text(), /휴지통.*프로젝트 이력.*원본/);
  await p.click('취소');
  assert.deepEqual(p.calls, []);
  await p.click('전체 선택');
  await p.click('선택 영구 삭제');
  assert.match(p.text(), /3장.*선별 1장/);
  await p.click('3장 영구 삭제');
  assert.deepEqual(p.calls, [['remove', ['c', 'b', 'a']], 'close']);
});

test('a changed selection scope, revision or pick cancels confirmation even at the same count', async t => {
  const p = openPicker(t);
  await p.click('전체 선택');
  for (const change of [
    { revision: 'r2' }, { images: [{ id: 'c' }, { id: 'b' }, { id: 'new' }] },
    { picks: new Set(['c']) },
  ]) {
    await p.click('선택 영구 삭제');
    const confirm = p.button(p.marked().length + '장 영구 삭제');
    assert.ok(confirm);
    p.update(change);
    assert.equal(p.button(p.marked().length + '장 영구 삭제'), undefined);
    assert.ok(p.button('선택 영구 삭제'));
  }
  assert.deepEqual(p.calls, []);
  assert.deepEqual(p.marked(), ['b']);
});

test('failed removal keeps the remaining targets and requires a fresh confirmation to retry', async t => {
  let attempts = 0;
  const p = openPicker(t, { onRemove: async ids => {
    assert.deepEqual(ids, ['c', 'a']);
    attempts += 1;
    return attempts === 1 ? '저장 실패' : undefined;
  } });
  await p.click('미선별 컷 선택 (2장)');
  await p.click('선택 영구 삭제');
  await p.click('2장 영구 삭제');
  assert.match(p.text(), /저장 실패.*남은 대상 2장.*선택 영구 삭제/);
  assert.deepEqual(p.marked(), ['c', 'a']);
  assert.equal(p.button('2장 영구 삭제'), undefined);
  await p.click('선택 영구 삭제');
  await p.click('2장 영구 삭제');
  assert.equal(attempts, 2);
  assert.deepEqual(p.calls, []);
  assert.deepEqual(p.marked(), []);
  assert.ok(p.button('0장 휴지통으로 이동').props.disabled);
});

test('no unpicked cuts preserves the selection and no remaining targets suppresses retry advice', async t => {
  const p = openPicker(t, { picks: new Set(['c','b','a']), onRemove: async () => '저장 실패' });
  await p.click('전체 선택');
  assert.ok(p.button('미선별 컷 선택 (0장)').props.disabled);
  await p.click('선택 영구 삭제');
  await p.click('3장 영구 삭제');
  p.update({ images: [{ id: 'new' }] });
  assert.match(p.text(), /저장 실패.*남은 대상 0장/);
  assert.doesNotMatch(p.text(), /다시 시도/);
});

test('unreadable picks do not become unpicked cuts, and trash and restore stay available', async t => {
  const p = openPicker(t, { picks: undefined });
  await p.click('전체 선택');
  assert.ok(p.button('미선별 컷 선택').props.disabled);
  assert.ok(p.button('선택 영구 삭제').props.disabled);
  await p.click('3장 휴지통으로 이동');
  assert.deepEqual(p.calls, [['apply', ['c', 'b', 'a']], 'close']);
  const trash = openPicker(t, { restore: true, picks: undefined });
  assert.equal(trash.button('선택 영구 삭제'), undefined);
  assert.equal(trash.button('미선별 컷 선택'), undefined);
  await trash.click('전체 선택');
  await trash.click('3장 복원');
  assert.deepEqual(trash.calls, [['apply', ['c', 'b', 'a']], 'close']);
});
