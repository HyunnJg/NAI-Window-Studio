const assert = require('node:assert/strict');

module.exports = async function paintMaskDot(contents, evaluate) {
  const at = await evaluate(
    `(async () => {
      const surface = document.querySelector('.workspace-mask-editor canvas');
      surface.scrollIntoView({block:'center', behavior:'instant'});
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const bounds = surface.getBoundingClientRect();
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      return {x, y, target:document.elementFromPoint(x,y)?.tagName};
    })()`,
  );
  assert.equal(at.target, 'CANVAS', JSON.stringify(at));
  if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
  await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: at.x, y: at.y,
  });
  for (const type of ['mousePressed', 'mouseReleased'])
    await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type,
      x: at.x,
      y: at.y,
      button: 'left',
      clickCount: 1,
    });
};
