const assert = require('node:assert/strict');
const fs = require('node:fs');

module.exports = async function verifyPreview({
  contents,
  evaluate,
  click,
  fill,
  until,
  checks,
  expectedPNG,
  sideEffects,
  requests,
}) {
  const created = await evaluate(`(async () => {
    const { projects, generation } = window.electron;
    const draft = {
      name: 'Synthetic preview', selectedSceneId: 'scene-1',
      scenes: ['기쁨', '슬픔', '당황'].map((name, i) => ({
        id: 'scene-' + (i + 1), name,
        draft: {
          family: 'v5', prompt: 'garden', negativePrompt: 'mist',
          characters: [{
            id: 'actor', enabled: true, prompt: 'traveler, <표정.' + name + '>',
            negativePrompt: 'hat', cell: { row: 2, column: 2 }
          }],
          pieces: [{ key: '표정.' + name, text: ['smile', 'tears', 'blush'][i], multi: false }],
          placement: 'auto', resolution: 'portrait', seedMode: i ? 'random' : 'fixed', seed: '0',
          steps: '23', guidance: '7', qualityTags: 'standard', ucPreset: 'heavy'
        }
      }))
    };
    const initial = await projects.create(draft);
    if (!initial.ok) return initial;
    const { project, revision } = initial.value;
    const imported = await generation.importReference(project.id, revision,
      new Uint8Array(${JSON.stringify([...expectedPNG])}), 'reference', 'append');
    if (!imported.ok) return imported;
    for (const scene of draft.scenes) {
      scene.draft.reference = { ...imported.value.asset, role: 'character', strength: 0.8, preferSameOutfit: true };
    }
    return projects.save(project.id, revision, draft);
  })()`);
  assert.ok(created.ok, JSON.stringify(created.error));
  await click('[data-testid=project-list]');
  const selector = '[data-project-open="' + created.value.project.id + '"]';
  await until(() => evaluate(`!!document.querySelector('${selector}')`));
  await click(selector);
  await until(() =>
    evaluate("document.querySelector('#live-scene').length===3"),
  );
  await click('[data-testid=select-all-queue-scenes]');
  await fill('#live-repeats', '2');
  await fill('#live-prompt', 'sunny garden, afternoon');
  const status = () =>
    evaluate(`[document.querySelector('#live-prompt').value,
    document.querySelector('#live-seed').value,document.querySelector('#live-scene').length,
    document.querySelector('#live-seed-mode').value,document.querySelector('#live-repeats').value]`);
  const before = await status();
  const preview = () => click('[data-testid=preview-queue]');
  const close = () => click('[data-testid=close-shot-preview]');
  const text = () =>
    evaluate(
      "document.querySelector('[data-testid=shot-preview][open]').innerText",
    );
  sideEffects.length = 0;
  assert.ok(
    await evaluate(
      "document.querySelector('[data-testid=prepare-live-queue]').disabled",
    ),
  );
  await preview();
  assert.match(await text(), /3씬 × 2회 · 6장/);
  assert.match(await text(), /참조 6장 · 추가 30 Anlas/);
  assert.match(await text(), /고정 시드/);
  assert.match(await text(), /무작위/);
  assert.match(await text(), /sunny garden, afternoon/);
  assert.match(await text(), /캐릭터 1 기본 · <표정.기쁨>/);
  assert.equal(
    await evaluate("document.querySelectorAll('[data-shot-index]').length"),
    6,
  );
  assert.equal(
    await evaluate(
      "!!document.querySelector('[data-testid=shot-review],[data-testid=queue-confirm]')",
    ),
    false,
  );
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
    fs.writeFileSync(
      process.env.SDSTUDIO_GENERATION_SCREENSHOT,
      (await contents.capturePage()).toPNG(),
    );
  await click('[data-shot-index="5"]');
  assert.match(await text(), /traveler, blush/);
  await close();
  assert.deepEqual(await status(), before);
  for (const value of ['', 'abc']) {
    await fill('#live-seed', value);
    await preview();
    assert.match(await text(), /고정 시드를 확인/);
    assert.doesNotMatch(await text(), /시드 (NaN|0)/);
    await close();
  }
  await fill('#live-seed', '0');
  const model = (value) => evaluate(`(() => {
    const el = document.querySelector('#live-model');
    el.value = '${value}';
    el.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  await model('nai-diffusion-5-full-medium');
  await preview();
  assert.match(await text(), /참조 카드 수를 확인/);
  assert.doesNotMatch(await text(), /30 Anlas/);
  await close();
  await model('nai-diffusion-5-full');
  await fill('#live-prompt', '<missing.tag>');
  await preview();
  assert.match(await text(), /<missing.tag>/);
  await close();
  assert.deepEqual(sideEffects, []);
  assert.equal(requests(), 0);
  const unchanged = await evaluate(
    `window.electron.projects.open('${created.value.project.id}')`,
  );
  assert.equal(unchanged.value.revision, created.value.revision);
  assert.deepEqual(
    unchanged.value.project.scenes,
    created.value.project.scenes,
  );
  // Discard the synthetic, deliberately dirty draft before the native quit check.
  await click('[data-testid=project-list]');
  await click('[data-testid=project-new]');
  await until(() =>
    evaluate("document.querySelector('[data-testid=project-confirm]')?.open"),
  );
  await click('[data-testid=project-confirm-discard]');
  await until(() =>
    evaluate("document.querySelector('#live-scene').length===1"),
  );
  checks.push(
    'offline preview: 3x2 shots, 30 reference Anlas, unsaved edits, missing piece, fixed repeat and card origin, no auth, write, reservation or generation',
  );
};
