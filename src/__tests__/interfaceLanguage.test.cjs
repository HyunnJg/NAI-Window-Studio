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

test('weight warnings identify the character position in the current language', () => {
  const samples = [
    ['1..5::tag::', 'nai-diffusion-5-full', 1],
    ['a, 1.5::tag::', 'nai-diffusion-3', 4],
    ['{tag]', 'nai-diffusion-5-full', 5],
  ];
  for (const [input, model, pos] of samples) {
    for (const [lang, prefix] of [['ko', pos + '번째 문자'], ['en', 'Character ' + pos], ['ja', pos + '文字目']]) {
      setInterfaceLanguage(lang);
      const [note] = inspectWeights(input, model).notes;
      assert.ok(note?.startsWith(prefix + ' · '), note);
    }
  }
});

test('image checks use the active language even after loading Director Tools', async () => {
  const prepare = require('../renderer/generation/directorInput').default;
  for (const [lang, format, size] of [['en', /Choose PNG/, /32 MiB and 16 megapixels/],
    ['ja', /PNG、JPEG/, /1600万画素/], ['ko', /WebP 이미지를/, /16메가픽셀/]]) {
    setInterfaceLanguage(lang);
    await assert.rejects(prepare(new Blob(['invalid'])), format);
    await assert.rejects(prepare({ size: 32 * 1024 * 1024 + 1 }), size);
  }
});

test('switching language refreshes existing connection checks and wildcard warnings', t => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const { useConnectionHistory, forgetConnection } = require('../renderer/auth/connectionHistory');
  const Importer = require('../renderer/componenets/WildcardImporter').default;
  const pieces = [];
  let check, renderer;
  function Panel() {
    check = useConnectionHistory('gemini');
    return React.createElement(Importer, { pieces, sceneLabel: 'A' });
  }
  act(() => { renderer = create(React.createElement(Panel)); });
  t.after(() => {
    act(() => renderer.unmount());
    forgetConnection('gemini');
  });
  assert.equal(check.label, '이번 실행의 연결 확인 전');
  act(() => check.record(true, 'model $& {0}'));
  const json = JSON.stringify({ name: 'set', pieces: [{ name: 'face', prompt: ['{smile'] }] });
  act(() => renderer.root.findByType('textarea').props.onChange({target:{value:json}}));
  act(() => renderer.root.findByProps({'data-testid':'wildcard-preview'}).props.onClick());
  for (const [lang, status, warning] of [['en', 'Succeeded', /Check braces/],
    ['ja', '成功', /波括弧/], ['ko', '성공', /중괄호/]]) {
    setInterfaceLanguage(lang);
    act(() => renderer.update(React.createElement(Panel)));
    assert.ok(check.label.endsWith('model $& {0} · ' + status), check.label);
    assert.match(renderer.root.findByProps({role:'status'}).children.join(''), warning);
    assert.equal(renderer.root.findByType('textarea').props.value, json);
  }
  setInterfaceLanguage('en');
  act(() => check.record(false));
  assert.equal(check.label, 'Last connection check this session · Failed');
  act(() => forgetConnection('gemini'));
  assert.equal(check.label, 'No connection check this session');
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
