const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  createWorkspaceState: createRandomWorkspaceState,
  projectWorkspaceDraft,
  moveWorkspaceCharacter,
  previewErrorMessage,
} = require('../renderer/preview/workspaceDraft');
const { MockBackend } = require('../renderer/backends/mockBackend');

const createWorkspaceState = () => {
  const state = createRandomWorkspaceState();
  state.draft.seedMode = 'fixed';
  return state;
};

test('workspace starts with independent memory drafts and explicit placeholder IDs', () => {
  const first = createWorkspaceState();
  const second = createWorkspaceState();
  first.draft.characters[0].prompt = 'edited';
  assert.notEqual(second.draft.characters[0].prompt, 'edited');
  const request = projectWorkspaceDraft(second.draft);
  assert.equal(request.parameters.seed, 0);
  assert.equal(request.model, 'fixture-model-not-for-api');
  assert.equal(request.parameters.sampler, 'fixture-sampler');
  assert.equal(request.parameters.noise_schedule, 'fixture-noise-schedule');
});

test('grid selections remain source data and are projected without mutation', () => {
  const { draft } = createWorkspaceState();
  draft.placement = 'manual';
  draft.characters[0].cell = { row: 4, column: 0 };
  const before = structuredClone(draft);
  const request = projectWorkspaceDraft(draft).parameters;
  assert.deepEqual(request.v4_prompt.caption.char_captions[0].centers, [
    { x: 0.1, y: 0.9 },
  ]);
  assert.deepEqual(draft, before);
  draft.placement = 'auto';
  assert.deepEqual(
    projectWorkspaceDraft(draft).parameters.v4_prompt.caption.char_captions[0]
      .centers,
    [],
  );
  draft.characters[0].cell.column = 5;
  assert.throws(() => projectWorkspaceDraft(draft), /grid cell/);
});

test('moving or disabling a character preserves identity and matching negative prompts', () => {
  const { draft } = createWorkspaceState();
  const original = draft.characters;
  draft.characters = moveWorkspaceCharacter(
    draft.characters,
    'character-2',
    -1,
  );
  assert.equal(original[0].id, 'character-1');
  assert.equal(draft.characters[0].id, 'character-2');
  assert.deepEqual(
    projectWorkspaceDraft(
      draft,
    ).parameters.v4_negative_prompt.caption.char_captions.map(
      (x) => x.char_caption,
    ),
    ['scarf', 'hat'],
  );
  draft.characters[0].enabled = false;
  assert.equal(
    projectWorkspaceDraft(draft).parameters.v4_prompt.caption.char_captions
      .length,
    1,
  );
});

test('an empty prompt is preserved while a blank fixed seed is rejected', () => {
  const { draft } = createWorkspaceState();
  draft.seed = '';
  assert.throws(() => projectWorkspaceDraft(draft), /seed/);
  draft.seed = '0';
  draft.prompt = '';
  draft.characters = [];
  assert.equal(projectWorkspaceDraft(draft).input, '');
});

test('mock modern preview stays in memory and reports simulated failures without file writes', async (t) => {
  t.mock.method(global, 'fetch', () => {
    throw new Error('network forbidden');
  });
  const backend = new MockBackend();
  const request = projectWorkspaceDraft(createWorkspaceState().draft);
  const image = await backend.renderDraftPreview(request, 'success');
  assert.match(image, /^data:image\/svg\+xml/);
  assert.equal(backend.previewRequests.length, 1);
  request.parameters.seed = 88;
  assert.equal(backend.previewRequests[0].parameters.seed, 0);
  for (const scenario of ['prompt-length', 'connection'])
    await assert.rejects(backend.renderDraftPreview(request, scenario));
  assert.equal(backend.files.size, 0);
  assert.equal(backend.generations.length, 0);
});

test('error messages explain length and connection failures without inventing a token count', () => {
  assert.match(previewErrorMessage({ code: 'PROMPT_TOO_LONG' }), /입력 한도/);
  assert.doesNotMatch(
    previewErrorMessage({ code: 'PROMPT_TOO_LONG' }),
    /512|토큰/,
  );
  assert.match(previewErrorMessage({ code: 'CONNECTION' }), /입력은 그대로/);
});

test('validation localization uses stable codes even when English copy changes', () => {
  const {
    PreviewContractError,
  } = require('../renderer/backends/genVendors/naiPreviewContract');
  for (const [code, field, pattern] of [
    ['INLINE_SYNTAX', undefined, /\| 문법/],
    ['CHARACTER_LIMIT', undefined, /캐릭터 수/],
    ['EMPTY_CHARACTER_PROMPT', undefined, /활성 캐릭터/],
    ['INVALID_NUMBER', 'seed', /시드는/],
    ['INVALID_NUMBER', 'steps', /스텝은/],
    ['INVALID_NUMBER', 'guidance', /가이던스는/],
  ])
    assert.match(
      previewErrorMessage(
        new PreviewContractError(code, 'Completely changed wording', field),
      ),
      pattern,
    );
  assert.doesNotMatch(
    previewErrorMessage(new Error('seed Inline Too many')),
    /시드는|문법|캐릭터 수/,
  );
});


test('connected scenes snapshot current edits, copy image links independently and stop at the project limit', () => {
  const { appendWorkspaceScene, createEmptyWorkspace } = require('../renderer/generation/connectedDraft');
  const { selectWorkspaceScene } = require('../renderer/preview/workspaceDraft');
  const { PROJECT_LIMITS, validateProjectContent } = require('../workspaceProject');
  const initial = createEmptyWorkspace();
  initial.draft.prompt = 'edited before saving';
  initial.draft.pieces = [{ key: 'art.coat', text: 'blue', multi: false }];
  initial.draft.reference = {
    id: crypto.randomUUID(), role: 'character', strength: 0.8, preferSameOutfit: true,
    sourceHash: 'a'.repeat(64), uploadHash: 'b'.repeat(64),
    sourceBytes: 256, uploadBytes: 128, width: 832, height: 1216,
  };
  initial.scenes[0].name = '가'.repeat(113) + '🌿🌿';
  const copy = appendWorkspaceScene(initial, 'copy', 'copy-1');
  validateProjectContent({ name: 'test', scenes: copy.scenes, selectedSceneId: copy.selectedSceneId });
  assert.equal(copy.selectedSceneId, 'copy-1');
  assert.deepEqual(copy.draft, initial.draft);
  assert.deepEqual(copy.scenes[0].draft, initial.draft);
  assert.notEqual(copy.scenes[0].draft.reference, copy.scenes[1].draft.reference);
  assert.ok(copy.scenes[1].name.isWellFormed());
  assert.ok(copy.scenes[1].name.length <= PROJECT_LIMITS.sceneNameLength);
  copy.draft.prompt = 'copy only';
  const blank = appendWorkspaceScene(copy, 'blank', 'blank-1');
  assert.deepEqual(blank.draft, createEmptyWorkspace().draft);
  assert.equal(selectWorkspaceScene(blank, 'copy-1').draft.prompt, 'copy only');
  assert.equal(selectWorkspaceScene(blank, initial.selectedSceneId).draft.prompt, initial.draft.prompt);
  let full = blank;
  while (full.scenes.length < PROJECT_LIMITS.scenes)
    full = appendWorkspaceScene(full, 'blank', 'extra-' + full.scenes.length);
  assert.equal(new Set(full.scenes.map(scene => scene.name)).size, full.scenes.length);
  assert.equal(appendWorkspaceScene(full, 'copy', 'overflow'), full);
});
