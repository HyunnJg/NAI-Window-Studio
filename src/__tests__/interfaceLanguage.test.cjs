const test = require('node:test');
const assert = require('node:assert/strict');
const messages = require('../interfaceMessages.json');
const { tx, readInterfaceLanguage, setInterfaceLanguage, interfaceLanguage } = require('../interfaceLanguage');
const { createEmptyWorkspace } = require('../renderer/generation/connectedDraft');
const { blankRecipe } = require('../renderer/generation/sceneRecipe');
const { reviewCardCuts } = require('../renderer/generation/recipeCutBatch');
const { generationMessage } = require('../renderer/generation/generationPresentation');
const { emotionCuts } = require('../workspaceEmotionCuts');
const { suggestedExpressionId, missingGameAssetEmotions } = require('../gameAssetExport');
const { nameRules, resultFilenames } = require('../resultNaming');
const { shotChoices, expandGenerationDraft } = require('../workspacePromptPieces');
const { REFERENCE_COST_NOTICE } = require('../workspaceReference');
const { inspectWeights } = require('../promptInspection');

test.afterEach(() => setInterfaceLanguage('ko'));

test('Korean is the fallback for unknown settings and unavailable translations', () => {
  assert.equal(interfaceLanguage(), 'ko');
  for (const value of [null, undefined, {}, 'fr', 'EN', 42]) {
    assert.equal(readInterfaceLanguage(value), 'ko');
  }
  assert.equal(tx('삭제'), '삭제');
  setInterfaceLanguage('ja');
  assert.equal(tx('미번역 문구 {0}', 'saved $& {0}'), '미번역 문구 saved $& {0}');
  assert.equal(tx('설정'), '設定');
  setInterfaceLanguage('en');
  assert.equal(tx('설정'), 'Settings');
  assert.equal(tx('‘{0}’을 영구 삭제할까요?', '기쁨 $& {0}'), 'Permanently delete “기쁨 $& {0}”?');
});

test('all UI messages have both translations and exactly matching placeholder multisets', () => {
  const slots = s => (s.match(/\{\d+\}/g) ?? []).sort();
  for (const [key, pair] of Object.entries(messages)) {
    assert.ok(key.trim());
    assert.equal(pair.length, 2, key);
    for (const translation of pair) {
      assert.ok(translation.trim(), key);
      assert.deepEqual(slots(translation), slots(key), key);
    }
  }
});

test('cost, validation, export labels and accessibility messages follow language even after module load', () => {
  const samples = ['ko', 'en', 'ja'].map(lang => {
    setInterfaceLanguage(lang);
    return [
      REFERENCE_COST_NOTICE(), generationMessage({code:'OFFLINE'}), nameRules.recipe,
      tx('환경설정 닫기'), inspectWeights('{smile', 'nai-diffusion-5-full').notes[0],
      tx('선택한 씬 {0}장 예약 검토', 6),
    ];
  });
  for (const [i, label] of samples[0].entries()) {
    assert.ok(label);
    assert.equal(new Set(samples.map(s => s[i])).size, 3, label);
  }
  for (const sample of samples) assert.match(sample[0], /5 Anlas/);
});

test('rebuilding a queue, wildcard sweep and asset filenames never translates saved data', () => {
  function snapshot(lang) {
    setInterfaceLanguage(lang);
    const scene = createEmptyWorkspace().scenes[0];
    scene.name = '설정';
    Object.assign(scene.draft, {
      prompt: '기쁨, {smile|wave}, <그림.장소>',
      negativePrompt: 'UC, {bad hands|text}',
      characters: [{id:'c',enabled:true,prompt:'{red|blue} shirt',negativePrompt:'{lowres|blurry}'}],
      pieces: [{key:'그림.장소',multi:true,text:'garden\nroom'}],
    });
    const choices = shotChoices(scene.draft, 42);
    const expanded = choices.map(({key}) =>
      expandGenerationDraft(scene.draft, 42, {candidate:{key, index:1}}));
    const cuts = emotionCuts.filter(c => ['happy','sad','embarrassed'].includes(c.assetId));
    const recipe = { ...blankRecipe(), name: '환경설정' };
    const plan = reviewCardCuts(recipe, cuts, false, scene, [], [scene]);
    const assets = cuts.map(c => ({
      characterId: '설정', expressionId: suggestedExpressionId(c.name, 'en'),
    }));
    const images = [
      { id:'a', sceneId:scene.id, naming:{recipe:recipe.name,preset:'표정',number:1,situation:cuts[0].name,shot:2} },
      { id:'b', sceneId:scene.id, origin:'edited', editNumber:1 },
    ];
    return {
      choices, expanded, plan, assets,
      missing: missingGameAssetEmotions(assets.slice(1), cuts.map(c => c.name)),
      names: ['scene','recipe','preset'].map(rule => [...resultFilenames(images,[scene],rule)]),
    };
  }
  const base = snapshot('ko');
  assert.equal(base.choices.length, 5);
  assert.equal(base.plan.scenes.length, 3);
  assert.deepEqual(base.assets.map(a => a.expressionId), ['happy','sad','embarrassed']);
  assert.deepEqual(base.missing[0].missing, ['기쁨']);
  for (const lang of ['en','ja','ko']) assert.deepEqual(snapshot(lang), base);
});
