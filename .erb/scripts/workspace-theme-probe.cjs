const assert = require('node:assert/strict');

exports.pastelColors = {
  blossom: { empty: 'rgb(238, 219, 227)', mat: 'rgb(226, 219, 222)' },
  sky: { empty: 'rgb(214, 230, 242)', mat: 'rgb(215, 223, 229)' },
  leaf: { empty: 'rgb(220, 233, 206)', mat: 'rgb(220, 225, 214)' },
};

exports.checkResultToolbar = async (evaluate, empty) => {
  const layout = await evaluate(`(() => {
    const trash = document.querySelector('[data-testid=open-result-trash]');
    const toolbar = trash.parentElement;
    const message = document.querySelector('.workspace-result-scroll .connected-history-empty');
    const range = document.createRange();
    if (message) range.selectNodeContents(message);
    const right = toolbar.getBoundingClientRect().right - parseFloat(getComputedStyle(toolbar).paddingRight);
    return { rightGap: right - trash.getBoundingClientRect().right, lines: range.getClientRects().length };
  })()`);
  assert.ok(Math.abs(layout.rightGap) <= 1, 'trash aligns with the end of the toolbar');
  if (empty) assert.equal(layout.lines, 1, 'the empty message fits on one line');
};
