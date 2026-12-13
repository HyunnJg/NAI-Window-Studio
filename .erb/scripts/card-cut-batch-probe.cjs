const assert = require('node:assert/strict');
const fs = require('node:fs');
const { BrowserWindow } = require('electron');

module.exports = async ({
  contents,
  evaluate,
  click,
  fill,
  until,
  checks,
  requests,
  expectedPNG,
}) => {
  const capture = async (label) => {
    const file = process.env.SDSTUDIO_GENERATION_SCREENSHOT;
    if (!file) return;
    await evaluate(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
    );
    fs.writeFileSync(
      file + '.' + label + '.png',
      (await contents.capturePage()).toPNG(),
    );
  };
  const ready = (selector) =>
    until(() => evaluate(`!!document.querySelector('${selector}:enabled')`));
  const project = () =>
    evaluate(`(async () => {
    const api = window.electron.projects;
    const { id } = (await api.list()).value[0];
    return (await api.open(id)).value.project;
  })()`);
  const rows = () =>
    evaluate(
      "Array.from(document.querySelectorAll('[data-testid=queue-confirm] li'), el => el.textContent)",
    );
  const review = (n) => until(async () => (await rows()).length === n);
  const send = async (total) => {
    await click('[data-testid=send-live-queue]');
    await until(
      async () =>
        requests() === total &&
        !(await evaluate('window.electron.generation.status()')).value.active,
    );
    await ready('[data-testid=manage-recipe]');
  };

  assert.ok(
    (
      await evaluate(
        "window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)",
      )
    ).ok,
  );
  await fill('#live-prompt', 'garden');
  await fill('#live-interval', '0');
  await fill('#live-repeats', '2');
  await click('[data-testid=add-live-character]');
  await fill('[data-character-prompt]', 'traveler, blue coat');
  await fill('[data-character-negative]', 'hat');
  await evaluate(`(() => {
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array(${JSON.stringify([...expectedPNG])})], 'synthetic.png', {type:'image/png'}));
    const picker = document.querySelector('[data-testid=metadata-file]');
    picker.files = files.files;
    picker.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
  await ready('[data-testid=image-use-reference]');
  await click('[data-testid=image-use-reference]');
  await until(() =>
    evaluate(
      "!!document.querySelector('[data-testid=reference-panel] img')?.naturalWidth",
    ),
  );
  await ready('[data-testid=manage-recipe]');
  await click('[data-testid=manage-recipe]');
  await click('[data-testid=emotion-cuts] summary');
  await click('#emotion-cuts-all');
  await evaluate(`(() => {
    const source = document.querySelector('[data-testid=extra-cut-source]');
    source.value = 'paste';
    source.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  const poses = Array.from({ length: 40 }, (_, i) => '포즈' + (i + 1));
  await fill(
    '[data-testid=extra-cut-text]',
    poses.map((name, i) => name + '\tpose ' + (i + 1)).join('\n'),
  );
  await ready('[data-testid=review-cut-batch]');
  assert.match(
    await evaluate(
      "document.querySelector('[data-testid=cut-batch-cost]').textContent",
    ),
    /250 Anlas/,
  );
  const win = BrowserWindow.fromWebContents(contents);
  const size = win.getContentSize();
  const showBatch = () =>
    evaluate(
      "document.querySelector('[data-testid=review-cut-batch]').scrollIntoView({block:'end'})",
    );
  await showBatch();
  await capture('choices');
  win.setMinimumSize(360, 500);
  win.setContentSize(390, 844);
  await until(() => evaluate('innerWidth === 390'));
  await showBatch();
  await capture('narrow');
  assert.ok(
    await evaluate(`(() => {
    const dialog = document.querySelector('.workspace-manager');
    const rect = dialog.querySelector('[data-testid=review-cut-batch]').getBoundingClientRect();
    return dialog.scrollWidth <= dialog.clientWidth && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  })()`),
  );
  win.setContentSize(...size);
  await until(() => evaluate('innerWidth === ' + size[0]));
  const original = await project();
  await click('[data-testid=preview-cut-batch]');
  assert.equal(await evaluate("document.querySelectorAll('[data-shot-index]').length"),50);
  assert.match(await evaluate("document.querySelector('.shot-stats').textContent"),/250 Anlas/);
  await click('[data-testid=close-shot-preview]');
  assert.deepEqual(await project(),original);
  await click('[data-testid=review-cut-batch]');
  await review(50);
  await capture('review');
  assert.equal(
    await evaluate(
      "!!document.querySelector('dialog[open] [data-testid=scene-recipe-editor]')",
    ),
    false,
  );
  assert.match(
    await evaluate(
      "document.querySelector('[data-testid=queue-reference-cost]').textContent",
    ),
    /250 Anlas/,
  );
  const names = [
    '기쁨',
    '슬픔',
    '분노',
    '공포',
    '놀람',
    '혐오',
    '신뢰',
    '기대',
    '당황',
    '질투',
    ...poses,
  ];
  const combined = await project();
  assert.equal(combined.scenes.length, 51);
  const [source, ...shots] = combined.scenes;
  const labels = await rows();
  shots.forEach((scene, index) => {
    assert.equal(scene.naming.situation, names[index]);
    assert.ok(labels[index].includes(scene.name));
    assert.deepEqual(scene.draft.reference, source.draft.reference);
    assert.equal(scene.draft.prompt, 'garden');
    assert.equal(scene.draft.characters[0].id, source.draft.characters[0].id);
    assert.equal(scene.draft.characters[0].negativePrompt, 'hat');
    assert.ok(
      scene.draft.characters[0].prompt.startsWith('traveler, blue coat\n\n'),
    );
  });
  assert.equal(requests(), 0);
  assert.equal(combined.images.length, 0);
  await click('[data-testid=queue-confirm] > button:last-of-type');
  await ready('[data-testid=clear-queue-selection]');
  checks.push(
    'ten emotions plus forty named poses give a single ordered review with 250 reference Anlas, no transmission',
  );

  // Exercise three of those scenes with local synthetic PNGs only.
  await click('[data-testid=clear-queue-selection]');
  for (const shot of [shots[0], shots[1], shots[10]])
    await click(`[data-queue-scene="${shot.id}"]`);
  await click('[data-testid=prepare-live-queue]');
  await review(3);
  await send(3);
  const images = (await project()).images;
  const mode = '.gallery-primary-actions button[aria-pressed]';
  await ready(mode);
  await click(mode);
  for (const { id } of [shots[0], shots[10]]) {
    const image = images.find((item) => item.sceneId === id);
    const button = `[data-image-id="${image.id}"]`;
    await ready(button);
    await click(button);
    await until(() =>
      evaluate(
        `document.querySelector('${button}')?.getAttribute('aria-pressed') === 'true'`,
      ),
    );
  }
  const asset = '[data-testid=gallery-game-assets]';
  await ready(asset);
  await click(asset);
  const identifiers = () =>
    evaluate(
      `Array.from(document.querySelectorAll('[data-testid^=game-asset-filename-]'), el => el.textContent).sort()`,
    );
  for (const i of [1, 2]) {
    await fill(`[data-testid=game-asset-character-${i}]`, 'Mina');
    await fill(`[data-testid=game-asset-expression-${i}]`, 'look' + i);
  }
  const before = await identifiers();
  assert.deepEqual(before, ['Mina_look1_01.png', 'Mina_look2_01.png']);
  await click('[data-testid=game-asset-close]');
  await ready('[data-testid=prepare-unpicked]');
  await click('[data-testid=prepare-unpicked]');
  await review(1);
  assert.ok((await rows())[0].includes(shots[1].name));
  assert.equal(requests(), 3);
  await send(4);
  const updated = await project();
  assert.equal(updated.images.length, 4);
  const supplement = updated.images.find(
    (item) => !images.some((old) => old.id === item.id),
  );
  assert.equal(supplement.sceneId, shots[1].id);
  const extraPick = `[data-image-id="${supplement.id}"]`;
  await ready(extraPick);
  await click(extraPick);
  await until(() =>
    evaluate(
      `document.querySelector('${extraPick}')?.getAttribute('aria-pressed') === 'true'`,
    ),
  );
  await ready(asset);
  await click(asset);
  const namesAfter = await identifiers();
  assert.equal(namesAfter.length, 3);
  assert.deepEqual(
    namesAfter.filter((name) => name.startsWith('Mina_')),
    before,
  );
  await click('[data-testid=game-asset-close]');
  checks.push(
    'only the missing scene is reviewed and reshot, preserving both picked game asset IDs and filenames',
  );
};
