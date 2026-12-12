const assert = require('node:assert/strict');
const fs = require('node:fs');
const { BrowserWindow } = require('electron');

module.exports = async ({ contents, evaluate, click, fill, until }) => {
  const win = BrowserWindow.fromWebContents(contents);
  const capture = async (label) => {
    const file = process.env.SDSTUDIO_GENERATION_SCREENSHOT;
    if (!file) return;
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    fs.writeFileSync(file + '.' + label + '.png', (await contents.capturePage()).toPNG());
  };
  // Leave the main UC tab active. A new wildcard dialog must have its own explicit target.
  await fill('#live-prompt', 'garden');
  await click('.connected-scene-prompts [aria-controls=live-negative]');
  await fill('#live-negative', 'fog');
  await click('[data-testid=add-live-character]');
  await click('[data-testid=add-live-character]');
  const ids = await evaluate("Array.from(document.querySelectorAll('[data-character-id]'), el => el.dataset.characterId)");
  assert.equal(ids.length, 2);
  for (const id of ids) {
    await fill(`[data-character-prompt="${id}"]`, 'traveler');
    await fill(`[data-character-negative="${id}"]`, id === ids[1] ? 'hat, ' : 'hat');
  }
  await click('[data-testid=open-wildcards]');
  await click('[data-testid=piece-emotions] summary');
  await click('[data-testid=piece-emotions] input[value=sad]');
  await click('[data-testid=piece-emotions] button');
  await click('[data-testid=piece-emotions] input[value=happy]');
  assert.equal(await evaluate("document.querySelector('[data-testid=piece-emotions] button').disabled"), true);
  await click('[data-testid=piece-reset]');
  assert.equal(await evaluate("document.querySelector('[data-testid=piece-emotions] button').disabled"), false);
  await click('[data-testid=piece-emotions] input[value=sad]');
  await capture('emotions');
  await click('[data-testid=piece-emotions] button');
  assert.equal(await evaluate("document.querySelector('[data-testid=piece-multi]').checked"), true);
  assert.equal(await evaluate(`document.querySelector('[aria-label="조각 내용"]').value`), 'happy, smile\nsad, tears');
  assert.equal(await evaluate("document.querySelectorAll('[data-piece-insert]').length"), 0);
  await click('[data-testid=piece-emotions] summary');
  await fill('[aria-label="조각 이름"]', '인물.표정');
  await click('[data-testid=save-scene-piece]');
  const insert = '[data-piece-insert="인물.표정"]';
  const label = () => evaluate(`document.querySelector('${insert}').textContent`);
  assert.match(await label(), /씬 전체 프롬프트에 삽입/);
  await evaluate(`(() => {
    const select = document.querySelector('[data-testid=piece-target]');
    select.value = ${JSON.stringify(ids[1])};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await click('[data-testid=piece-uc]');
  assert.match(await label(), /캐릭터 2 UC에 삽입/);
  assert.match(await evaluate("document.querySelector('.piece-current').textContent"), /hat, $/);
  await capture('target');
  const size = win.getContentSize();
  win.setMinimumSize(360, 500);
  win.setContentSize(390, 844);
  await until(() => evaluate('innerWidth === 390'));
  assert.ok(await evaluate(`(() => {
    const dialog = document.querySelector('.workspace-manager');
    return dialog.scrollWidth <= dialog.clientWidth &&
      ['[data-testid=piece-target]', '[data-testid=piece-uc]', '${insert}'].every(selector => {
        const r = dialog.querySelector(selector).getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      });
  })()`));
  await click(insert);
  assert.match(await evaluate("document.querySelector('.piece-current').textContent"), /hat, <인물.표정>$/);
  await capture('narrow');
  await click('[data-testid=library-close]');
  win.setContentSize(...size);
  await until(() => evaluate('innerWidth === ' + size[0]));
  assert.deepEqual(await evaluate(`[
    document.querySelector('#live-prompt').value, document.querySelector('#live-negative').value,
    ...Array.from(document.querySelectorAll('[data-character-prompt]'), el => el.value),
    ...Array.from(document.querySelectorAll('[data-character-negative]'), el => el.value),
  ]`), ['garden', 'fog', 'traveler', 'traveler', 'hat', 'hat, <인물.표정>']);
  assert.match(await evaluate("document.querySelector('.wildcard-shots').textContent"), /캐릭터 2 부정/);
  await click('[data-testid=prepare-wildcard-shots]');
  await until(() => evaluate("document.querySelectorAll('[data-testid=queue-confirm] li').length === 2"));
  const rows = await evaluate("Array.from(document.querySelectorAll('[data-testid=queue-confirm] li'), el => el.textContent)");
  assert.match(rows[0], /후보 1 · happy, smile · 시드 7/);
  assert.match(rows[1], /후보 2 · sad, tears · 시드 7/);
  await click('[data-testid=queue-confirm] > button:last-of-type');
  await until(() => evaluate("!document.querySelector('[data-testid=queue-confirm]')"));
};
