const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('crypto');
const {
  buildRecipeScenes,
  matchRecipeScenes,
  sceneOptionLabels,
} = require('../renderer/generation/sceneRecipe');
const { inspectPieceImport, expandDraft } = require('../workspacePromptPieces');
const { MODELS, draftSize, resolveSize } = require('../workspaceCatalog');
const { bindBasicGeneration } = require('../main/nai/workspaceBinding');
const {
  createConnectedWorkspaceState,
} = require('../renderer/generation/connectedDraft');
const base = createConnectedWorkspaceState().scenes[0];
require.extensions['.css'] = () => {};
test('literal scene names that include a scene number still have distinct labels', () => {
  const scenes = ['정원', '정원', '정원 (씬 1)'].map((name) => ({
    ...base,
    name,
  }));
  assert.equal(new Set(sceneOptionLabels(scenes)).size, scenes.length);
  assert.deepEqual(sceneOptionLabels([{ name: '  ' }]), ['이름 없는 씬']);
  const unnamed = sceneOptionLabels([{ name: '' }, { name: '   ' }, { name: '이름 없는 씬' }]);
  assert.equal(new Set(unnamed).size, 3);
  assert.ok(unnamed.every(label => label.startsWith('이름 없는 씬')));
});

test('first reference shows workspace scene and card positions while selection follows IDs', (t) => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const Panel = require('../renderer/componenets/SceneRecipePanel').default;
  const manage = {};
  t.mock.method(require('react-dom'), 'createPortal', (editor, host) => {
    assert.equal(host, manage);
    return editor;
  });
  const card = { id: 'face', role: 'character', strength: 1 };
  const outfit = { ...card, id: 'outfit' };
  const copiedFace = { ...card, preferSameOutfit: true };
  const scene = (id, name, reference, ...additionalReferences) => ({
    ...base,
    id,
    name,
    draft: { ...base.draft, reference, additionalReferences },
  });
  const first = scene('first', '정원', card);
  const middle = scene('middle', '실내', card);
  const last = scene('last', '정원', copiedFace, outfit);
  const actor = {
    kind: 'character',
    id: 'a',
    name: '단비',
    prompt: 'portrait',
    negativePrompt: '',
  };
  const draftReceiver = React.createRef();
  let renderer, prepared;
  const render = (sources, host = manage) =>
    React.createElement(Panel, {
      manage: host,
      base: first,
      baseLabel: sceneOptionLabels(sources)[sources.indexOf(first)],
      sources,
      presets: [actor],
      canPrepare: true,
      repeats: '1',
      draftReceiver,
      onReveal() {},
      onRepeats() {},
      onCreate(rows) {
        prepared = rows;
      },
    });
  act(() => {
    renderer = create(render([first, middle, last]));
  });
  t.after(() => act(() => renderer.unmount()));
  act(() => {
    draftReceiver.current({
      name: '보충 촬영',
      styleId: '',
      characterIds: ['a'],
      referenceByCharacter: { a: 'face' },
      situations: [{ name: '기쁨', setting: '', emotion: 'smile', characterId: 'a', assetCharacterId: '단비' }],
    });
  });
  const options = () =>
    new Map(
      renderer.root
        .findAllByType('option')
        .map((item) => [item.props.value, item]),
    );
  const label = (value) => options().get(value).children.join('');
  assert.equal(label('first/face'), '정원 (씬 1) · 참조 1 · 캐릭터 · 강도 1');
  assert.equal(label('face'), label('first/face'));
  assert.equal(label('middle/face'), '실내 · 참조 1 · 캐릭터 · 강도 1');
  assert.equal(label('last/face'), '정원 (씬 3) · 참조 1 · 캐릭터 · 강도 1');
  assert.equal(label('last/outfit'), '정원 (씬 3) · 참조 2 · 캐릭터 · 강도 1');
  const sourceName = () => renderer.root.findByProps({ className: 'recipe-source-summary' })
    .findByType('strong').children[0];
  assert.equal(sourceName(), '정원 (씬 1)');

  const picker = () => options().get('last/face').parent;
  act(() => picker().props.onChange({ target: { value: 'last/face' } }));
  act(() =>
    renderer.update(
      render([scene('last', '정원', outfit, copiedFace), middle, first]),
    ),
  );
  assert.equal(picker().props.value, 'last/face');
  assert.equal(sourceName(), '정원 (씬 3)');
  assert.equal(label('last/face'), '정원 (씬 1) · 참조 2 · 캐릭터 · 강도 1');
  act(() => renderer.update(render([last, middle, first], null)));
  assert.equal(renderer.root.findAllByProps({ 'data-testid': 'save-recipe' }).length, 0);
  act(() => renderer.update(render([last, middle, first])));
  assert.equal(picker().props.value, 'last/face');
  act(() => renderer.update(render([last, middle, first], null)));

  act(() =>
    renderer.root
      .findByProps({ 'data-testid': 'prepare-recipe' })
      .props.onClick(),
  );
  assert.deepEqual(prepared[0].draft.reference, copiedFace);
});

test('a scoped reservation keeps the original cut number and its character reference', () => {
  const card = { id: 'face', role: 'character', strength: 1 };
  const source = { ...base, id: 'studio', draft: { ...base.draft, reference: card } };
  const presets = ['a', 'b'].map((id) => ({
    kind: 'character', id, name: id, prompt: 'portrait', negativePrompt: '',
  }));
  const recipe = {
    name: '촬영', styleId: '', characterIds: ['a', 'b'],
    referenceByCharacter: { a: 'none', b: 'studio/face' },
    situations: [
      { name: '공통', setting: '', emotion: 'smile' },
      { name: '', setting: '', emotion: 'frown', characterId: 'b' },
    ],
  };
  const build = (limit, scope) =>
    buildRecipeScenes(recipe, source, presets, limit, () => 'test-id', [source], scope);
  const all = build(3);
  assert.equal(all.length, 3);
  const [selected] = build(1, { characterId: 'b', cutIndex: 1 });
  assert.deepEqual(selected, all[2]);
  assert.equal(selected.name, '촬영 · b · 2');
  assert.deepEqual(selected.draft.reference, card);
  assert.deepEqual(build(0, { characterId: 'a', cutIndex: 1 }), []);
});

test('recipe review reuses identical scenes once each and preserves queue order', () => {
  const scene = (id, prompt = 'same') => ({
    ...base,
    id,
    draft: { ...base.draft, prompt },
  });
  const existing = [scene('first'), scene('second')];
  const candidates = [scene('a'), scene('b', 'edited'), scene('c'), scene('d')];
  const { ids, additions } = matchRecipeScenes(existing, candidates);
  assert.deepEqual(ids, ['first', 'b', 'second', 'd']);
  assert.deepEqual(
    additions.map((s) => s.id),
    ['b', 'd'],
  );
  assert.deepEqual(matchRecipeScenes([...existing, ...additions], candidates), {
    ids,
    additions: [],
  });
});
test('saved recipes load in the sidebar and are edited only in the manager', (t) => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const Panel = require('../renderer/componenets/SceneRecipePanel').default;
  const legacy = {
    name: '기존 조합', styleId: '', characterIds: [],
    situations: [{ name: '일출', setting: 'sunrise', emotion: '' }],
  };
  const values = new Map([['sdstudio.scene-recipes.v1', JSON.stringify([legacy])]]);
  const originalStorage = Object.getOwnPropertyDescriptor(global, 'localStorage');
  Object.defineProperty(global, 'localStorage', { configurable: true, value: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } });
  t.after(() => {
    if (originalStorage) Object.defineProperty(global, 'localStorage', originalStorage);
    else delete global.localStorage;
  });
  const host = {};
  t.mock.method(require('react-dom'), 'createPortal', (editor, target) => {
    assert.equal(target, host);
    return editor;
  });
  let renderer, prepared;
  const render = (manage) => React.createElement(Panel, {
    manage, base, baseLabel: base.name, sources: [base], presets: [], canPrepare: true, repeats: '1',
    onManage: () => renderer.update(render(host)),
    onCreate: (rows) => { prepared = rows; },
  });
  act(() => { renderer = create(render(null)); });
  t.after(() => act(() => renderer.unmount()));
  const byId = (id) => renderer.root.findByProps({ 'data-testid': id });
  const editor = () => byId('scene-recipe-editor');
  assert.deepEqual(renderer.root.findAllByType('input').map(input => input.props.id), ['recipe-repeats']);
  act(() => renderer.root.findByType('select').props.onChange({ target: { value: legacy.name } }));
  act(() => byId('prepare-recipe').props.onClick());
  assert.match(prepared[0].draft.prompt, /sunrise/);
  act(() => byId('manage-recipe').props.onClick());
  const name = () => editor().findAllByType('input')[0];
  act(() => name().props.onChange({ target: { value: '아침 촬영' } }));
  act(() => renderer.update(render(null)));
  act(() => byId('prepare-recipe').props.onClick());
  assert.match(prepared[0].name, /아침 촬영/);
  act(() => byId('manage-recipe').props.onClick());
  assert.equal(name().props.value, '아침 촬영');
  act(() => byId('save-recipe').props.onClick());
  const { readRecipes, readRecipeShelf, changeRecipeShelf, writeRecipes } = require('../renderer/generation/savedRecipes');
  const storedNames = () => readRecipes().map(r => r.name);
  assert.deepEqual(storedNames(), [legacy.name, '아침 촬영']);
  act(() => byId('delete-recipe').props.onClick());
  const confirm = editor().findByProps({ 'aria-label': '조합 삭제 확인' });
  act(() => confirm.findAllByType('button')[1].props.onClick());
  assert.deepEqual(storedNames(), [legacy.name]);
  assert.deepEqual(readRecipeShelf().trash, []);
  writeRecipes([...readRecipes(), { ...legacy, name: '아침 촬영' }]);
  changeRecipeShelf(readRecipeShelf(), [1], 'trash');
  assert.deepEqual(readRecipeShelf().trash.map(r => r.name), ['아침 촬영']);
  writeRecipes([...readRecipes(), { ...legacy, name: '아침 촬영' }]);
  assert.throws(() => changeRecipeShelf(readRecipeShelf(), [0], 'restore'), /이름/);
  writeRecipes([legacy]);
  changeRecipeShelf(readRecipeShelf(), [0], 'restore');
  assert.deepEqual(storedNames(), [legacy.name, '아침 촬영']);
  assert.deepEqual(JSON.parse(values.get('sdstudio.scene-recipes.v1')), [legacy]);
});

test('the current scene piece editor inserts existing names and saves wildcard candidates', (t) => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const Panel = require('../renderer/componenets/PromptPiecePanel').default;
  const pieces = [{ key: 'art.weather', text: 'clear', multi: true }];
  let renderer, inserted, updated;
  act(() => {
    renderer = create(React.createElement(Panel, {
      sceneLabel: '정원', pieces, disabled: false,
      draft: { ...base.draft, prompt: 'sunset', pieces },
      onInsert: (patch) => { inserted = patch; },
      onChange: (next) => { updated = next; },
    }));
  });
  t.after(() => act(() => renderer.unmount()));
  const { root } = renderer;
  assert.match(root.findByType('h3').children.join(''), /현재 씬 · 정원/);
  assert.deepEqual(root.findAllByType('details').map(el => el.props['data-testid']), ['piece-emotions']);
  assert.equal(root.findAllByProps({ type: 'file' }).length, 0);
  act(() => root.findByProps({ 'data-piece-insert': 'art.weather' }).props.onClick());
  assert.deepEqual(inserted, { prompt: 'sunset, <art.weather>' });
  act(() => root.findByProps({ 'data-testid': 'piece-editor-key' }).props.onChange({ target: { value: 'art.weather' } }));
  act(() => root.findByType('textarea').props.onChange({ target: { value: '{rain|snow}\n\nclear' } }));
  act(() => root.findByProps({ 'data-testid': 'save-scene-piece' }).props.onClick());
  assert.deepEqual(updated, [{ key: 'art.weather', text: '{rain|snow}\nclear', multi: true }]);
});
test('a full project can review a reused scene and blocks a new scene before saving', (t) => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const Panel = require('../renderer/componenets/SceneRecipePanel').default;
  const { blankRecipe } = require('../renderer/generation/sceneRecipe');
  const { PROJECT_LIMITS } = require('../workspaceProject');
  const [match] = buildRecipeScenes(blankRecipe(), base, [], 1, randomUUID);
  const sources = Array.from({ length: PROJECT_LIMITS.scenes }, (_, i) => ({
    ...base,
    id: String(i),
  }));
  const panel = () =>
    React.createElement(Panel, {
      base,
      sources: [...sources],
      presets: [],
      canPrepare: true,
      repeats: '2',
    });
  let renderer;
  act(() => {
    renderer = create(panel());
  });
  t.after(() => act(() => renderer.unmount()));
  const button = () =>
    renderer.root.findByProps({ 'data-testid': 'prepare-recipe' });
  assert.equal(button().props.disabled, true);
  assert.match(
    renderer.root
      .findByProps({ 'data-testid': 'recipe-scene-counts' })
      .children.join(''),
    /남은 씬 자리는 0개/,
  );
  sources[1] = match;
  act(() => renderer.update(panel()));
  assert.equal(button().props.disabled, false);
});
test('built-in emotions add editable cuts to a fresh workspace, and only to the chosen actor when present', (t) => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const Panel = require('../renderer/componenets/SceneRecipePanel').default;
  const {
    createEmptyWorkspace,
  } = require('../renderer/generation/connectedDraft');
  const manage = {};
  t.mock.method(require('react-dom'), 'createPortal', (editor) => editor);
  const { scenes, draft } = createEmptyWorkspace();
  assert.equal(scenes.length, 1);
  assert.equal(draft.prompt, '');
  assert.equal(draft.negativePrompt, '');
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
  ];
  for (const withActors of [false, true]) {
    const scene = structuredClone(scenes[0]);
    scene.draft.prompt = 'quiet garden';
    if (withActors)
      scene.draft.characters = ['A', 'B'].map((id) => ({
        id,
        enabled: true,
        prompt: id,
        negativePrompt: '',
        cell: { row: 2, column: 2 },
      }));
    let renderer, result;
    act(() => {
      renderer = create(
        React.createElement(Panel, {
          manage,
          presets: [],
          sources: [scene],
          base: scene,
          repeats: '2',
          canPrepare: true,
          onCreate: (rows) => {
            result = rows;
          },
        }),
      );
    });
    t.after(() => act(() => renderer.unmount()));
    const picker = renderer.root
      .findAllByType('details')
      .find(
        (p) =>
          p
            .findAllByType('summary')
            .some((s) => s.children[0] === '기본 감정 10종') &&
          p.findAllByType('summary').length === 1,
      );
    act(() =>
      picker
        .findAllByType('input')[0]
        .props.onChange({ target: { checked: true } }),
    );
    act(() => picker.findByType('button').props.onClick());
    if (withActors) {
      const select = renderer.root
        .findAllByType('select')
        .find((s) =>
          s.findAllByType('option').some((o) => o.props.value === 'B'),
        );
      act(() => select.props.onChange({ target: { value: 'B' } }));
    }
    act(() =>
      renderer.root
        .findByProps({ 'data-testid': 'prepare-recipe' })
        .props.onClick(),
    );
    assert.deepEqual(
      result.map((r) => r.name.split(' · ').pop()),
      names,
    );
    assert.equal(scene.draft.prompt, 'quiet garden');
    for (const row of result) {
      if (withActors) {
        assert.equal(row.draft.prompt, scene.draft.prompt);
        assert.equal(row.draft.characters[0].prompt, 'A');
        assert.match(row.draft.characters[1].prompt, /^B\n\n\S/);
      } else assert.match(row.draft.prompt, /^quiet garden, \S/);
    }
  }
});
test('two characters and two paired settings become four named independent queue scenes', () => {
  const presets = ['a', 'b'].map((id) => ({
    kind: 'character',
    id,
    name: id,
    prompt: id,
    negativePrompt: 'hat',
    deleted: false,
  }));
  const recipe = {
    name: 'travel',
    styleId: '',
    characterIds: ['a', 'b'],
    situations: [
      { name: 'garden', setting: 'garden', emotion: 'happy' },
      { name: 'rain', setting: 'raining', emotion: 'sad' },
    ],
  };
  const scenes = buildRecipeScenes(recipe, base, presets, 4, randomUUID);
  assert.equal(new Set(scenes.map((s) => s.id)).size, 4);
  assert.deepEqual(
    scenes.map((s) => s.name),
    [
      'travel · a · garden',
      'travel · a · rain',
      'travel · b · garden',
      'travel · b · rain',
    ],
  );
  assert.deepEqual(
    scenes.map((s) => s.draft.characters[0].prompt),
    ['a, happy', 'a, sad', 'b, happy', 'b, sad'],
  );
  assert.equal(scenes[0].draft.resolution, base.draft.resolution);
  assert.throws(() => buildRecipeScenes(recipe, base, [], 4, randomUUID));
  assert.throws(() => buildRecipeScenes(recipe, base, presets, 3, randomUUID));
});
test('cut preparation rejects ambiguous targets, missing I2I and unsafe paragraph replacement', () => {
  const actor = {
    id: 'actor',
    enabled: true,
    prompt: 'hair and clothing',
    negativePrompt: '',
    cell: { row: 2, column: 2 },
  };
  const draft = { ...base.draft, characters: [actor] };
  const cut = {
    name: 'shot',
    setting: '',
    emotion: 'overhead view',
    cutMode: 'append',
  };
  const make = (row, characters = [actor]) =>
    buildRecipeScenes(
      { name: 'shots', styleId: '', characterIds: [], situations: [row] },
      { ...base, draft: { ...draft, characters } },
      [],
      1,
      randomUUID,
    );
  assert.equal(
    make(cut)[0].draft.characters[0].prompt,
    'hair and clothing\n\noverhead view',
  );
  assert.throws(() => make({ ...cut, cutMode: 'replace' }), /빈 줄/);
  assert.throws(() => make(cut, [actor, { ...actor, id: 'another' }]), /카드/);
  assert.throws(() => make(cut, []), /카드/);
  assert.throws(() => make({ ...cut, img2imgStrength: '0' }), /변형 원본/);
  for (const invalid of ['1.01', '-0.1', 'NaN', '0x1'])
    assert.throws(() => make({ ...cut, img2imgStrength: invalid }));
  assert.deepEqual(make({ ...cut, included: false }), []);
});
test('multi pieces exclude only whitespace lines at import and when binding old drafts', () => {
  const text = ' dark hair \r\n \t\r\ngray hair\r\n';
  const piece = { key: 'art.hair', multi: true, text };
  const library = (prompt) => ({
    name: 'art',
    pieces: [{ name: 'hair', multi: true, prompt }],
  });
  const imported = inspectPieceImport(library(text));
  assert.equal(imported.ignored, 2);
  assert.equal(imported.pieces[0].text, ' dark hair \ngray hair');
  const draft = { ...base.draft, prompt: '<art.hair>', pieces: [piece] };
  const seen = new Set();
  for (let seed = 0; seed < 128; seed++) {
    const selected = expandDraft(draft, seed).prompt;
    seen.add(selected);
    assert.equal(
      expandDraft({ ...draft, pieces: imported.pieces }, seed).prompt,
      selected,
    );
  }
  assert.deepEqual(seen, new Set([' dark hair ', 'gray hair']));
  assert.throws(() => inspectPieceImport(library('\n \t')), /art\.hair\.prompt.*후보가 비어/);
  assert.throws(
    () => expandDraft({ ...draft, pieces: [{ ...piece, text: '  \n' }] }, 1),
    /UNSUPPORTED_DRAFT/,
  );
  assert.equal(
    expandDraft({ ...draft, pieces: [{ ...piece, multi: false }] }, 1).prompt,
    text,
  );
});

test('model IDs, caption generations, sizes and medium effort constraints agree', () => {
  for (const model of Object.keys(MODELS)) {
    const draft = {
      ...base.draft,
      model,
      family: model.startsWith('nai-diffusion-5') ? 'v5' : 'v4.5',
      resolution: 'large_portrait',
    };
    const { request } = bindBasicGeneration({ ...base, draft });
    assert.equal(request.model, model);
    assert.deepEqual(
      [request.parameters.width, request.parameters.height],
      [1024, 1536],
    );
    const v3 = model.endsWith('-3');
    assert.equal('v4_prompt' in request.parameters, !v3);
    if (model.endsWith('medium')) {
      assert.equal(request.parameters.steps, 14);
      assert.ok(
        !request.parameters.negative_prompt.includes(base.draft.negativePrompt),
      );
    }
  }
  assert.deepEqual(
    draftSize({ ...base.draft, family: 'v4.5', resolution: 'square' }),
    { width: 512, height: 512 },
  );
  assert.throws(() => resolveSize('2000x2000'));
  assert.throws(() => resolveSize('2048x2048'));
});
test('V3 libraries, nested choices and weighted braces keep fixed seeds reproducible', () => {
  const { pieces } = inspectPieceImport({
    library: {
      art: {
        pieces: [
          { name: 'hair', prompt: '{red|blue} hair\nblack hair', multi: true },
        ],
      },
    },
  });
  const draft = {
    ...base.draft,
    pieces,
    prompt: '{{portrait}}, <art.hair>, ||day|night||',
  };
  const samples = Array.from(
    { length: 12 },
    (_, i) => expandDraft(draft, i).prompt,
  );
  assert.ok(new Set(samples).size > 2);
  assert.equal(expandDraft(draft, 0).prompt, samples[0]);
  samples.forEach((x) =>
    assert.match(x, /^\{\{portrait\}\}, (red|blue|black) hair, (day|night)$/),
  );
  assert.throws(() =>
    expandDraft(
      {
        ...draft,
        pieces: [{ key: 'art.hair', text: '<art.hair>', multi: false }],
      },
      1,
    ),
  );
  assert.throws(() => inspectPieceImport({ name: 'bad', pieces: [null] }), /bad\.pieces\[0\].*조각 객체/);
});
test('a situation can target one character; missing character references block preparation', () => {
  const a = {
    kind: 'character',
    id: 'a',
    name: 'actor A',
    prompt: 'coat',
    negativePrompt: '',
    deleted: false,
  };
  const b = { ...a, id: 'b', name: 'actor B' };
  const scene = {
    ...base,
    draft: {
      ...base.draft,
      reference: { id: 'current' },
      additionalReferences: [{ id: 'shared-style' }],
    },
  };
  const other = {
    ...base,
    draft: { ...base.draft, reference: { id: 'other' } },
  };
  const recipe = {
    name: 'set',
    styleId: '',
    characterIds: ['a', 'b'],
    referenceByCharacter: { a: 'other', b: 'none' },
    situations: [
      { name: 'both', setting: 'garden', emotion: '' },
      { name: 'A only', setting: 'boat', emotion: 'happy', characterId: 'a' },
    ],
  };
  const jobs = buildRecipeScenes(recipe, scene, [a, b], 3, randomUUID, [other]);
  assert.deepEqual(
    jobs.map((s) => s.draft.reference?.id),
    ['other', 'other', undefined],
  );
  assert.deepEqual(
    jobs.map((s) => s.draft.additionalReferences?.map((r) => r.id)),
    [['shared-style'], ['shared-style'], undefined],
  );
  const copy = {
    ...other,
    id: 'copy',
    draft: { ...other.draft, reference: { id: 'other', strength: 2 } },
  };
  const withCopy = {
    ...recipe,
    referenceByCharacter: { a: 'copy/other', b: 'none' },
  };
  assert.equal(
    buildRecipeScenes(withCopy, scene, [a, b], 3, randomUUID, [other, copy])[0]
      .draft.reference.strength,
    2,
  );
  const shared = {
    ...recipe,
    referenceByCharacter: { a: 'shared-style', b: 'none' },
  };
  const promoted = buildRecipeScenes(shared, scene, [a, b], 3, randomUUID, [
    scene,
  ])[0];
  assert.equal(promoted.draft.reference.id, 'shared-style');
  assert.equal(promoted.draft.additionalReferences, undefined);
  assert.throws(
    () => buildRecipeScenes(recipe, scene, [a, b], 3, randomUUID, []),
    /참조/,
  );
});
