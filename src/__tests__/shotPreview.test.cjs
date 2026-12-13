const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createEmptyWorkspace,
} = require('../renderer/generation/connectedDraft');
const {
  previewShots,
  shotText,
} = require('../renderer/generation/shotPreview');
const { bindBasicGeneration } = require('../main/nai/workspaceBinding');
const { MIN_GENERATION_BYTES } = require('../workspaceProject');
const storage = {
  images: 630,
  trashedImages: [{}, {}, {}, {}],
  remainingBytes: MIN_GENERATION_BYTES,
};
const reference = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'character',
  strength: 1,
  preferSameOutfit: true,
  sourceHash: 'b'.repeat(64),
  uploadHash: 'a'.repeat(64),
  sourceBytes: 80,
  uploadBytes: 90,
  width: 832,
  height: 1216,
};
function scene(id, draft = {}) {
  return { id, name: id, draft: { ...createEmptyWorkspace().draft, ...draft } };
}

test('preview reuses scenes in project order, counts trash and charges each reference per image', () => {
  const scenes = ['기쁨', '슬픔', '당황'].map((id) => scene(id, { reference }));
  const proposed = [scenes[2], scenes[0], scenes[1]].map((s) => ({
    ...s,
    id: '',
  }));
  const project = [scene('other'), scenes[0], scenes[1]];
  const before = structuredClone({ project, proposed });
  const plan = previewShots(project, { recipe: proposed }, 2, storage);
  assert.deepEqual(
    plan.items.map((i) => i.scene.name),
    ['기쁨', '슬픔', '당황', '기쁨', '슬픔', '당황'],
  );
  assert.deepEqual(
    plan.items.map((i) => i.repeat),
    [1, 1, 1, 2, 2, 2],
  );
  assert.notEqual(plan.items[0].scene.draft, project[1].draft);
  assert.notEqual(plan.items[2].scene.draft, proposed[0].draft);
  assert.equal(plan.added, 1);
  assert.equal(plan.references, 6);
  assert.equal(plan.extra, 30);
  assert.equal(plan.slots, 6);
  assert.equal(plan.freeMiB, 32);
  assert.equal(plan.limited, false);
  assert.ok(plan.random && !plan.fixed);
  assert.deepEqual({ project, proposed }, before);
  assert.equal(
    previewShots(project, { recipe: proposed }, 2, { ...storage, images: 631 })
      .limited,
    true,
  );
  assert.equal(
    previewShots(project, { recipe: proposed }, 2, {
      ...storage,
      remainingBytes: MIN_GENERATION_BYTES - 1,
    }).limited,
    true,
  );
});

test('fixed seed zero, nested piece origins and actual base/UC/character captions agree', () => {
  const s = scene('actor', {
    seedMode: 'fixed',
    seed: '0',
    prompt: 'blue coat, <style.light>',
    negativePrompt: 'mist',
    qualityTags: 'standard',
    transparentBackground: true,
    ucPreset: 'heavy',
    characters: [
      { enabled: false, prompt: '<unused.none>', negativePrompt: '' },
      { enabled: true, prompt: '<衣装.上着>', negativePrompt: '<color.bad>' },
      { enabled: true, prompt: ' ', negativePrompt: '<unused.none>' },
    ],
    pieces: [
      { key: 'style.light', text: 'sunny', multi: false },
      { key: '衣装.上着', text: '<color.good> coat', multi: false },
      { key: 'color.good', text: 'blue', multi: true },
      { key: 'color.bad', text: 'red', multi: false },
    ],
  });
  const before = structuredClone(s);
  const plan = previewShots([s], { ids: [s.id] }, 2, storage);
  assert.ok(plan.fixed && !plan.random);
  assert.deepEqual(
    plan.items.map((i) => i.seed),
    [0, 0],
  );
  const { fields, origins } = shotText(plan.items[0], true);
  const { request } = bindBasicGeneration(s);
  assert.deepEqual(
    fields.map((f) => f.text),
    [
      request.input,
      request.parameters.negative_prompt,
      request.parameters.v4_prompt.caption.char_captions[0].char_caption,
      request.parameters.v4_negative_prompt.caption.char_captions[0]
        .char_caption,
    ],
  );
  assert.deepEqual(
    origins.find((o) => o.value === 'blue'),
    {
      field: '캐릭터 2 기본',
      path: ['衣装.上着', 'color.good'],
      value: 'blue',
    },
  );
  assert.deepEqual(s, before);
});

test('missing, cyclic and empty pieces are visible and medium ignores its disabled UC', () => {
  const check = (draft) =>
    previewShots([scene('s', draft)], { ids: ['s'] }, 1, storage).items[0]
      .problem;
  assert.match(
    check({
      characters: [
        { enabled: true, prompt: 'person', negativePrompt: '<衣装.上着>' },
      ],
    }),
    /캐릭터 1 부정.*<衣装.上着>/,
  );
  for (const text of ['<loop.key>', '  \n ']) {
    assert.ok(
      check({
        prompt: '<loop.key>',
        pieces: [{ key: 'loop.key', text, multi: true }],
      }),
    );
  }
  assert.equal(
    check({
      model: 'nai-diffusion-5-full-medium',
      negativePrompt: '<ignored.missing>',
    }),
    '',
  );
  assert.ok(check({ seedMode: 'fixed', seed: '4294967296' }));
});

test('a sweep keeps its supplied seed and changes only the requested candidate', () => {
  const s = scene('same', {
    seedMode: 'fixed',
    seed: '7',
    prompt: '{red|blue}, {day|night}',
    qualityTags: 'none',
  });
  const sweep = { key: '@기본 프롬프트:0', seed: 7 };
  const plan = previewShots([s], { ids: [s.id], sweep }, 2, storage);
  assert.equal(plan.fixed, false);
  assert.deepEqual(
    plan.items.map((i) => i.seed),
    [7, 7],
  );
  const values = plan.items.map((i) => shotText(i).fields[0].text);
  assert.deepEqual(
    values,
    [0, 1].map(
      (index) =>
        bindBasicGeneration(s, () => 7, {}, { key: sweep.key, index }).request
          .input,
    ),
  );
  assert.match(values[0], /^red,/);
  assert.match(values[1], /^blue,/);
});

test('multiple reference cards count separately, variations never count, and a preview has no ticket', () => {
  const s = scene('s', {
    reference,
    additionalReferences: [reference, reference],
    img2img: reference,
  });
  const result = previewShots([s], { ids: ['s'] }, 2, storage);
  assert.equal(result.extra, 30);
  assert.equal(result.references, 6);
  assert.equal('ticket' in result || 'queueId' in result, false);
  assert.deepEqual(previewShots([s], { ids: ['s'] }, 2, storage), result);
  assert.throws(() => previewShots([s], { ids: ['s'] }, 61, storage));
});
