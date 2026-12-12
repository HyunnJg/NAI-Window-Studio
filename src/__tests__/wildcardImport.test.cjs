const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  readWildcardText,
  planWildcardImport,
  scenePieceUses,
  wildcardExample,
  wildcardRequest,
} = require('../wildcardImport');
const { expandDraft, expandGenerationDraft, shotChoices } = require('../workspacePromptPieces');

const make = (key, text, multi = false) => ({ key, text, multi });
const draft = { prompt: '<인물.표정>', negativePrompt: '', characters: [] };

test('external AI example, fenced paste and both older library shapes use the same seeded choices', () => {
  const example = JSON.stringify(wildcardExample, null, 2);
  assert.ok(wildcardRequest.endsWith(example));
  const forms = [
    example,
    '결과입니다.\n```json\n' + example + '\n```\n끝',
    JSON.stringify({
      name: '인물',
      pieces: [
        {
          name: '표정',
          prompt: 'soft smile\nsurprised, wide eyes',
          multi: true,
        },
      ],
    }),
    JSON.stringify({
      library: {
        인물: {
          pieces: { 표정: 'soft smile\nsurprised, wide eyes' },
          multi: { 표정: true },
        },
      },
    }),
  ];
  for (const text of forms) {
    const { pieces } = readWildcardText(text);
    assert.deepEqual(pieces, [
      make('인물.표정', 'soft smile\nsurprised, wide eyes', true),
    ]);
    for (let seed = 0; seed < 8; seed++)
      assert.equal(
        expandDraft({ ...draft, pieces }, seed).prompt,
        expandDraft(
          { ...draft, pieces: readWildcardText(example).pieces },
          seed,
        ).prompt,
      );
  }
});

test('invalid inputs identify the offending piece or candidate and honor the UTF-8 byte limit', () => {
  const parse = (pieces) =>
    readWildcardText(JSON.stringify({ name: '표정', pieces }));
  assert.throws(
    () => parse([{ name: 'a.b', prompt: 'smile' }]),
    /pieces\[0\]\.name/,
  );
  assert.throws(() => parse([{ name: 'a', prompt: [] }]), /표정.a.prompt/);
  assert.throws(
    () => parse([{ name: 'a', prompt: ['ok', null] }]),
    /표정.a 후보 2/,
  );
  assert.throws(
    () =>
      parse([
        { name: 'a', prompt: 'x' },
        { name: 'a', prompt: 'y' },
      ]),
    /중복/,
  );
  assert.throws(() => readWildcardText('가'.repeat(350000)), /1 MiB/);
  assert.throws(() => readWildcardText('{"pieces": [],}'), /JSON 문법/);
  assert.equal(parse([{ name: 'a', prompt: ['a', ' ', 'b'] }]).ignored, 1);
});

test('import errors point to the original pasted comma and distinguish missing names and LoRA syntax', () => {
  const text = [
    '',
    '결과입니다.',
    '```json',
    '{',
    '  "name":"따옴표\\\"와 ,]",',
    '  "pieces": [',
    '    {"name":"웃음","prompt":["smile",]}',
    '  ]',
    '}',
    '```',
  ].join('\r\n');
  const line = text.split('\r\n')[6];
  const commaColumn = line.indexOf(',]') + 1;
  assert.throws(
    () => readWildcardText(text),
    new RegExp(`7행 ${commaColumn}열.*끝 쉼표를 지우세요`),
  );
  assert.throws(
    () => readWildcardText('\n  {"pieces":[],}'),
    /2행 15열.*끝 쉼표/,
  );
  assert.throws(
    () => readWildcardText('{"pieces": bad,}'),
    (e) =>
      !e.message.includes('끝 쉼표를 지우세요') && /JSON 문법/.test(e.message),
  );
  assert.throws(
    () => readWildcardText('{"pieces":[]}'),
    /모음 이름.*이름\(name\)을 입력/,
  );
  assert.throws(
    () => readWildcardText('{"name":"인물","pieces":[{"prompt":"smile"}]}'),
    /pieces\[0\].name.*이름\(name\)을 입력/,
  );
  const key = 'lora:coat_v1.5:1';
  const reference = make('인물.복장', `<${key}>`, true);
  assert.throws(
    () => planWildcardImport([], [reference]),
    /인물.복장 후보 1.*LoRA.*영문 태그/,
  );
  assert.doesNotThrow(() =>
    planWildcardImport([make(key, 'coat')], [reference]),
  );
});

test('only selected rows are merged and every selected candidate and nested dependency is checked', () => {
  const original = [make('g.one', 'old')],
    two = make('g.two', '<g.one>');
  assert.deepEqual(planWildcardImport(original, [two]).pieces, [
    ...original,
    two,
  ]);
  assert.deepEqual(
    planWildcardImport(original, [make('g.one', 'new')]).pieces,
    [make('g.one', 'new')],
  );
  assert.deepEqual(original, [make('g.one', 'old')]);
  assert.throws(
    () => planWildcardImport(original, [make('g.two', 'ok\n<g.none>', true)]),
    /g.two 후보 2.*g.none/,
  );
  assert.throws(
    () => planWildcardImport(original, [two, make('g.one', '<g.two>')]),
    /순환/,
  );
  assert.throws(
    () => planWildcardImport([], [make('g.two', '||rain|snow')]),
    /구분자/,
  );
  assert.match(
    planWildcardImport([], [make('g.two', '{smile')]).warning,
    /중괄호/,
  );
  assert.equal(
    planWildcardImport([], [make('g.two', '{{smile}}, <literal>')]).warning,
    '',
  );
  assert.throws(
    () =>
      planWildcardImport(
        Array.from({ length: 256 }, (_, i) => make('g.' + i, 'x')),
        [two],
      ),
    /257개/,
  );
});

test('deletion accounts for positive, negative, disabled character and nested piece references', () => {
  const text = '<인물.표정>';
  const uses = scenePieceUses('인물.표정', {
    ...draft,
    negativePrompt: text,
    characters: [{ enabled: false, prompt: text, negativePrompt: text }],
    pieces: [make('다른.조각', text), make('다른.이름', '<인물.표정2>')],
  });
  assert.deepEqual(uses, [
    '기본 프롬프트',
    '부정 프롬프트',
    '캐릭터 1 기본',
    '캐릭터 1 부정',
    '다른.조각',
  ]);
});

function insertionPanel(t, labels = { a: '여행자', b: '여행자' }) {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const Panel = require('../renderer/componenets/PromptPiecePanel').default;
  const pieces = [make('인물.표정', 'smile\ntears', true)];
  const source = {
    family: 'v5', prompt: 'garden', negativePrompt: 'fog', pieces,
    characters: ['a', 'b'].map(id => ({
      id, prompt: 'blue coat', negativePrompt: 'hat', enabled: true, cell: { row: 2, column: 2 },
    })),
  };
  const changes = [];
  const saves = [];
  let renderer;
  const render = (draft, disabled = false) => act(() => {
    const panel = React.createElement(Panel, {
      sceneLabel: '정원 (씬 2)', draft, pieces, disabled,
      characterLabels: labels,
      onInsert: (patch) => changes.push(patch),
      onChange: (next) => saves.push(next),
    });
    if (renderer) renderer.update(panel);
    else renderer = create(panel);
  });
  render(source);
  t.after(() => act(() => renderer.unmount()));
  const byId = id => renderer.root.findByProps({ 'data-testid': id });
  const choose = value => act(() => byId('piece-target').props.onChange({ target: { value } }));
  const button = () => renderer.root.findByProps({ 'data-piece-insert': pieces[0].key });
  return {
    source, changes, render, choose, button, byId, saves, root: renderer.root,
    options: () => byId('piece-target').findAllByType('option'),
    tail: () => renderer.root.findByProps({ className: 'piece-current' }).children.at(-1),
    uc: () => act(() => byId('piece-uc').props.onClick()),
    insert: () => act(() => button().props.onClick()),
    message: () => byId('piece-target-hint').children.join(''),
  };
}

test('copying an emotion subset keeps canonical order, protects edits and only saves on request', (t) => {
  const { act } = require('react-test-renderer');
  const f = insertionPanel(t);
  f.source.pieces.push(make('기본.감정', 'old', true));
  f.render(f.source);
  f.choose('b');
  f.uc();
  const select = id => act(() => f.byId('piece-emotions').findByProps({ value: id }).props.onChange({ target: { checked: true } }));
  const copy = () => f.byId('piece-emotions').findByType('button');
  select('embarrassed');
  select('happy');
  assert.equal(f.byId('piece-emotions').findAllByType('input').length, 11);
  act(() => copy().props.onClick());
  assert.equal(f.saves.length, 0);
  assert.equal(f.changes.length, 0);
  assert.equal(f.byId('piece-target').props.value, 'b');
  assert.equal(f.byId('piece-uc').props['aria-pressed'], true);
  select('sad');
  assert.equal(copy().props.disabled, true);
  act(() => f.byId('save-scene-piece').props.onClick());
  assert.deepEqual(f.saves[0], [...f.source.pieces, make('기본.감정2', 'happy, smile\nembarrassed, flustered, blush', true)]);
  assert.equal(f.changes.length, 0);
});

test('discard piece edits restores an existing piece or clears a new copy without changing insertion or saving', (t) => {
  const { act } = require('react-test-renderer');
  const f = insertionPanel(t);
  const input = label => f.root.findByProps({ 'aria-label': label });
  const picker = f.byId('piece-emotions');
  const select = id => act(() => picker.findByProps({ value: id }).props.onChange({ target: { checked: true } }));
  const reset = () => act(() => f.byId('piece-reset').props.onClick());
  const copy = () => picker.findByType('button');
  f.choose('b');
  f.uc();
  select('happy');
  act(() => copy().props.onClick());
  select('sad');
  assert.equal(copy().props.disabled, true);
  reset();
  assert.equal(input('조각 이름').props.value, '');
  assert.equal(input('조각 내용').props.value, '');
  assert.equal(f.byId('piece-multi').props.checked, false);
  assert.equal(copy().props.disabled, false);
  act(() => f.byId('piece-editor-key').props.onChange({ target: { value: '인물.표정' } }));
  act(() => input('조각 내용').props.onChange({ target: { value: 'changed' } }));
  act(() => f.byId('piece-multi').props.onChange({ target: { checked: false } }));
  reset();
  assert.equal(input('조각 이름').props.value, '인물.표정');
  assert.equal(input('조각 내용').props.value, 'smile\ntears');
  assert.equal(f.byId('piece-multi').props.checked, true);
  assert.equal(f.byId('piece-target').props.value, 'b');
  assert.equal(f.byId('piece-uc').props['aria-pressed'], true);
  assert.equal(f.root.findAllByProps({ 'data-testid': 'piece-reset' }).length, 0);
  assert.deepEqual([f.saves, f.changes], [[], []]);
});

test('insertion handles a trailing tag separator, empty input and intentional line breaks', (t) => {
  const f = insertionPanel(t);
  for (const [prompt, prefix] of [
    ['hat, ', 'hat, '], ['hat,', 'hat, '], ['hat  ', 'hat, '], ['   ', ''],
    ['hat,\n\n', 'hat,\n\n'], ['1.2::hat::\n', '1.2::hat::\n'],
  ]) {
    f.render({ ...f.source, prompt });
    if (!prompt.trim()) assert.equal(f.tail(), '비어 있음');
    f.insert();
    assert.deepEqual(f.changes.at(-1), { prompt: prefix + '<인물.표정>' });
  }
});

test('long preset labels and prompt fallbacks keep the card number and disabled state', (t) => {
  const f = insertionPanel(t, { a: '유'.repeat(120) });
  const [a, b] = f.source.characters;
  f.render({ ...f.source, characters: [a, { ...b, enabled: false, prompt: '🌿'.repeat(40) }] });
  assert.deepEqual(f.options().map(o => o.children.join('')), [
    '씬 전체', '캐릭터 1 · ' + '유'.repeat(31) + '…', '캐릭터 2 · ' + '🌿'.repeat(31) + '… · 꺼짐',
  ]);
});

test('insertion distinguishes matching card labels and expands candidates only in the chosen UC', (t) => {
  const f = insertionPanel(t);
  const original = structuredClone(f.source);
  assert.deepEqual(f.options().map(o => o.children.join('')), ['씬 전체', '캐릭터 1 · 여행자', '캐릭터 2 · 여행자']);
  f.choose('b');
  f.uc();
  assert.match(f.button().children.join(''), /캐릭터 2 UC에 삽입/);
  f.insert();
  const updated = { ...f.source, ...f.changes[0] };
  assert.deepEqual(f.source, original);
  assert.deepEqual(updated.characters[0], original.characters[0]);
  assert.deepEqual(updated.characters[1], { ...original.characters[1], negativePrompt: 'hat, <인물.표정>' });
  const [choice] = shotChoices(updated, 7);
  assert.deepEqual(choice.fields, ['캐릭터 2 부정']);
  for (const [index, text] of ['smile', 'tears'].entries()) {
    const result = expandGenerationDraft(updated, 7, { candidate: { key: choice.key, index } });
    assert.equal(result.characters[1].negativePrompt, 'hat, ' + text);
    assert.equal(result.characters[0].negativePrompt, 'hat');
    assert.equal(result.prompt, 'garden');
    assert.equal(result.negativePrompt, 'fog');
  }
  f.choose('');
  f.insert();
  assert.deepEqual(f.changes[1], { negativePrompt: 'fog, <인물.표정>' });
});

test('insertion follows the card ID across reordering and never falls back for a missing, disabled or unsupported card', (t) => {
  const f = insertionPanel(t);
  const [a, b] = f.source.characters;
  f.choose(b.id);
  f.render({ ...f.source, characters: [b, a] });
  f.insert();
  assert.equal(f.changes[0].characters[0].prompt, 'blue coat, <인물.표정>');
  assert.deepEqual(f.changes[0].characters[1], a);
  f.render({ ...f.source, characters: [a, { ...b, enabled: false }] });
  assert.ok(f.options()[2].props.disabled);
  assert.match(f.message(), /꺼져/);
  f.insert();
  f.render({ ...f.source, family: 'v4.5', model: 'nai-diffusion-3' });
  assert.match(f.message(), /모델/);
  f.insert();
  f.render({ ...f.source, characters: [a] });
  assert.ok(f.button().props.disabled);
  assert.match(f.message(), /없습니다/);
  f.insert();
  f.render(f.source, true);
  f.insert();
  assert.equal(f.changes.length, 1);
});

test('UC identifies stored-only Medium inputs and waiting cards before insertion', (t) => {
  const f = insertionPanel(t);
  f.uc();
  f.render({ ...f.source, model: 'nai-diffusion-5-full-medium' });
  assert.match(f.message(), /저장만/);
  f.insert();
  assert.deepEqual(f.changes[0], { negativePrompt: 'fog, <인물.표정>' });
  f.render({ ...f.source, characters: [{ ...f.source.characters[0], prompt: '  ' }] });
  f.choose('a');
  assert.match(f.message(), /프롬프트/);
});

test('current scene deletion lists saved recipe use and waits for explicit confirmation', (t) => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const Panel = require('../renderer/componenets/PromptPiecePanel').default;
  const pieces = [make('인물.표정', 'smile'), make('인물.복장', 'blue coat')];
  let renderer;
  let saved;
  act(() => {
    renderer = create(
      React.createElement(Panel, {
        sceneLabel: '시험',
        pieces,
        draft: { ...draft, prompt: '', pieces },
        recipeUses: (token) => (token === '<인물.표정>' ? ['기쁨 촬영'] : []),
        onChange: (next) => {
          saved = next;
        },
        disabled: false,
      }),
    );
  });
  t.after(() => act(() => renderer.unmount()));
  const root = renderer.root;
  const button = (name) =>
    root.findAllByType('button').find((b) => b.children.join('') === name);
  act(() =>
    root
      .findByProps({ 'data-testid': 'piece-editor-key' })
      .props.onChange({ target: { value: '인물.표정' } }),
  );
  act(() => button('조각 삭제').props.onClick());
  assert.match(
    JSON.stringify(
      root
        .findByProps({ 'aria-label': '조각 삭제 확인' })
        .findAllByType('p')
        .map((p) => p.children),
    ),
    /기쁨 촬영/,
  );
  act(() => button('돌아가기').props.onClick());
  assert.equal(saved, undefined);
  act(() => button('조각 삭제').props.onClick());
  act(() => button('삭제 확인').props.onClick());
  assert.deepEqual(saved, [pieces[1]]);
});
