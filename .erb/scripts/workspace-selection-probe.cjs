const assert = require('node:assert/strict');

module.exports = async function checkSelection({ contents, evaluate, click, until }) {
  const picker = '.workspace-image-picker';
  const count = () => evaluate("document.querySelectorAll('.workspace-result-scroll .connected-history .gallery-mark[data-picked=true]').length");
  const previous = await count();
  await click('.workspace-results-tray > summary');
  assert.equal(await evaluate("document.querySelector('.workspace-result-scroll').checkVisibility()"), false);
  await click('.workspace-results-tray > summary');
  await until(() => evaluate("document.querySelector('.workspace-result-scroll [data-testid=image-picker-open]').checkVisibility()"));
  const context = () => evaluate(`({
    scroll: document.querySelector('.workspace-result-scroll').scrollTop,
    scene: document.querySelector('#live-scene').value,
    seed: document.querySelector('[data-testid=generated-seed]').textContent,
    mode: document.querySelector('.gallery-export button[aria-pressed]').getAttribute('aria-pressed')
  })`);
  const before = await context();
  await click('.workspace-result-scroll [data-testid=image-picker-open]');
  await until(() => evaluate("!!document.querySelector('.workspace-image-picker[open] img')"));
  assert.equal(await evaluate(`(() => {
    const r = document.querySelector('.workspace-image-picker').getBoundingClientRect();
    return r.width === innerWidth && r.height === innerHeight;
  })()`), true);
  const ids = await evaluate("Array.from(document.querySelectorAll('.image-picker-grid [data-image-id][aria-pressed=false]'), e => e.dataset.imageId)");
  assert.ok(ids.length >= 2, 'fixture has two unmarked results');
  const card = (id) => `${picker} [data-image-id="${id}"]`;
  const mark = (id) => evaluate(`document.querySelector('${card(id)}').getAttribute('aria-pressed')`);
  const focusCard = id => evaluate(`document.querySelector('${card(id)}').focus()`);
  const arrow = (key, isComposing = false) => evaluate(`(() => {
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
      key: ${JSON.stringify(key)}, isComposing: ${isComposing}, bubbles: true, cancelable: true
    }));
    return document.activeElement.dataset.imageId;
  })()`);
  const order = await evaluate("Array.from(document.querySelectorAll('.image-picker-grid [data-image-id]'), b => b.dataset.imageId)");
  assert.ok(order.length >= 3);
  await focusCard(order[1]);
  assert.equal(await arrow('ArrowRight', true), order[1]);
  assert.equal(await arrow('ArrowLeft'), order[0]);
  assert.equal(await arrow('ArrowLeft'), order[0]);
  assert.equal(await arrow('ArrowRight'), order[1]);
  assert.equal(await arrow('ArrowRight'), order[2]);
  assert.equal(await count(), previous);
  // Keep this fixture's original picks intact for the single-click and comparison checks below.
  assert.deepEqual(order.slice(0, 3), ids.slice(0, 3));
  contents.debugger.attach('1.3');
  try {
    const send = async (type, index, modifiers = 0) => {
      const point = await evaluate(`(() => {
        const r = document.querySelector('${card(order[index])}').getBoundingClientRect();
        return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};
      })()`);
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type, ...point, modifiers, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
      });
    };
    const sweep = async (reverse, cancel) => {
      const first = reverse ? 2 : 0, last = reverse ? 0 : 2;
      await send('mousePressed', first);
      await send('mouseMoved', last);
      await send('mouseMoved', 1);
      await send('mouseMoved', last);
      await until(async () => await mark(order[1]) === String(!reverse));
      assert.equal(await count(), previous + (reverse ? 3 : 0));
      if (cancel) {
        contents.sendInputEvent({type:'keyDown', keyCode:'Escape', modifiers:['shift']});
        contents.sendInputEvent({type:'keyDown', keyCode:'Escape', modifiers:['isAutoRepeat']});
        contents.sendInputEvent({type:'keyUp', keyCode:'Escape'});
        await until(async () => await mark(order[1]) === 'false');
      }
      await send('mouseReleased', last);
      await until(async () => await count() === previous + (reverse || cancel ? 0 : 3));
    };
    await sweep(false, true);
    await send('mousePressed', 0);
    await evaluate(`document.querySelector('.workspace-image-picker .image-picker-grid').scrollTop = 250`);
    await until(() => evaluate("document.querySelectorAll('.image-picker-grid [aria-pressed=true]').length > 1"));
    contents.sendInputEvent({type:'keyDown', keyCode:'Escape'});
    contents.sendInputEvent({type:'keyUp', keyCode:'Escape'});
    await until(async () => await mark(order[0]) === 'false');
    await send('mouseReleased', 0);
    await evaluate(`document.querySelector('.workspace-image-picker .image-picker-grid').scrollTop = 0`);
    assert.equal(await count(), previous);
    await sweep(false, false);
    await sweep(true, false);
    await evaluate(`document.querySelector('${card(order[0])}').dispatchEvent(
      new PointerEvent('pointerdown', {bubbles:true,pointerType:'mouse',button:0,pointerId:99}))`);
    assert.equal(await mark(order[0]), 'false');
    await send('mousePressed', 0);
    await send('mouseReleased', 0);
    await until(async () => await count() === previous + 1);
    await send('mousePressed', 2, 8);
    await send('mouseReleased', 2, 8);
    await until(async () => await count() === previous + 3);
    await focusCard(order[2]);
    await arrow('Delete');
    await until(async () => await count() === previous + 2);
    assert.equal(await mark(order[2]), 'false');
    await send('mousePressed', 0, 8);
    await send('mouseReleased', 0, 8);
    await until(async () => await count() === previous);
    await focusCard(order[0]);
    contents.sendInputEvent({type:'keyDown',keyCode:'A',modifiers:['control']});
    contents.sendInputEvent({type:'keyUp',keyCode:'A',modifiers:['control']});
    await until(async () => await count() === order.length);
    assert.equal(await evaluate('document.activeElement.dataset.imageId'), order[0]);
    await arrow('Delete');
    await until(async () => await count() === order.length - 1);
    await focusCard(order.at(-1));
    contents.sendInputEvent({type:'keyDown', keyCode:'Enter', modifiers:['shift']});
    contents.sendInputEvent({type:'keyUp', keyCode:'Enter', modifiers:['shift']});
    await until(async () => await count() === previous);
    await focusCard(order[0]);
  } finally {
    contents.debugger.detach();
  }
  await click(card(ids[0]));
  await until(async () => await mark(ids[0]) === 'true');
  await click(picker + ' nav button:nth-child(2)');
  await click(card(ids[0]));
  await click(card(ids[1]));
  await until(() => evaluate("Array.from(document.querySelectorAll('.image-picker-pair img')).filter(img => img.naturalWidth > 0).length === 2"));
  await focusCard(ids[0]);
  assert.equal(await arrow('ArrowRight'), ids[1]);
  assert.equal(await arrow('ArrowRight'), ids[1]);
  assert.equal(await arrow('ArrowLeft'), ids[0]);
  assert.equal(await count(), previous + 1, 'choosing a pair preserves picks');
  await require('./original-comparison-probe.cjs').check({contents,evaluate,click,until});
  assert.equal(await count(), previous + 1, 'zoom and drag preserve picks');
  await click(card(ids[1]));
  await until(async () => await count() === previous + 2);
  await click(picker + ' header button');
  assert.deepEqual(await context(), before);
  assert.equal(await evaluate("document.activeElement.dataset.testid"), 'image-picker-open');

  // Exercise pointer capture across the boundary of the narrow drag handle.
  contents.debugger.attach('1.3');
  try {
    for (const [side, delta, panel] of [['left', 32, '.connected-input'], ['right', -32, '.connected-sidebar']]) {
      const width = () => evaluate(`document.querySelector('${panel}').getBoundingClientRect().width`);
      const before = await width();
      const handle = '.workspace-splitter.' + side;
      const point = await evaluate(`(() => { const r = document.querySelector('${handle}').getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)} })()`);
      const send = (type, x, buttons) => contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type, x, y: point.y, button: 'left', buttons, clickCount: 1,
      });
      await send('mouseMoved', point.x, 0);
      await send('mousePressed', point.x, 1);
      await send('mouseMoved', point.x + delta, 1);
      await until(async () => await width() >= before + 30);
      await send('mouseReleased', point.x + delta, 0);
      await until(() => evaluate(`localStorage.getItem('sdstudio.panel-width.${side}') !== null`));
      await evaluate(`document.querySelector('${handle}').dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))`);
      await until(async () => Math.abs(await width() - before) < 1);
    }
  } finally {
    contents.debugger.detach();
  }
};
