const assert = require('node:assert/strict');

module.exports = async ({ phase, evaluate, click, until, checks, requests }) => {
  const key = 'sdstudio.scene-recipes.v2';
  if (phase === 'saved-recipe-seed') {
    await evaluate(`(async () => {
      const library = window.electron.promptLibrary;
      const actors = [];
      for (const prompt of ['red coat', 'blue coat']) {
        const saved = await library.save((await library.read()).value.revision, {
          kind:'character', name:prompt, prompt, negativePrompt:'',
        });
        if (!saved.ok) throw Error(saved.code);
        actors.push(saved.value.entries.find(p => p.prompt === prompt).id);
      }
      localStorage.setItem('${key}', JSON.stringify([{
        name:'표정 세트', styleId:'', characterIds:actors,
        situations:[
          {name:'기쁨', emotion:'smile', setting:''},
          {name:'분노', emotion:'angry', setting:''},
          {name:'분노', emotion:'frown', setting:'', characterId:actors[1]},
          {name:'제외한 컷', emotion:'sleepy', setting:'', included:false}
        ]
      }]));
    })()`);
    checks.push('saved two character presets and an expression set with a paired and an excluded cut');
    return;
  }
  await click('[data-testid=project-save]');
  await until(() => evaluate("!!document.querySelector('[aria-label=저장됨]')"));
  const stored = await evaluate(`localStorage.getItem('${key}')`);
  const [recipe] = JSON.parse(stored);
  const sidebar = '[data-testid=scene-recipe]';
  const actor = '[data-testid=recipe-scope] label:first-of-type select';
  const cut = '[data-testid=recipe-scope] label:last-of-type select';
  const select = async (selector, value) => {
    await evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
  };
  const count = () => evaluate("document.querySelector('[data-testid=prepare-recipe]').textContent.trim()");
  await select(sidebar + ' select', recipe.name);
  assert.equal(await count(), '10장 예약 검토');
  await click('[data-testid=recipe-scope] summary');
  await select(cut, '2');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(actor)}).options[1].disabled`), true);
  assert.equal(await count(), '선택 범위 · 2장 예약 검토');
  await select(cut, '');
  await select(actor, recipe.characterIds[0]);
  assert.deepEqual(await evaluate(`Array.from(document.querySelector(${JSON.stringify(cut)}).options, o => o.value)`), ['', '0', '1']);
  await select(cut, '1');
  await click('[data-testid=recipe-scope] summary');
  assert.equal(await count(), '선택 범위 · 2장 예약 검토');
  const countBefore = await evaluate("document.querySelector('#live-scene').length");
  await click('[data-testid=preview-recipe]');
  assert.equal(await evaluate("document.querySelectorAll('[data-shot-index]').length"), 2);
  assert.ok(await evaluate("document.querySelector('[data-testid=shot-input]').textContent.includes('red coat · 분노')"));
  assert.equal(await evaluate("document.querySelector('#live-scene').length"), countBefore);
  await click('[data-testid=shot-review]');
  await until(() => evaluate("document.querySelectorAll('[data-testid=queue-confirm] li').length === 2"));
  assert.ok(await evaluate("Array.from(document.querySelectorAll('[data-testid=queue-confirm] li')).every(row => row.textContent.includes('red coat · 분노'))"));
  await click('[data-testid=queue-confirm] > button:last-of-type');
  await until(() => evaluate("!document.querySelector('[data-testid=queue-confirm]') && !!document.querySelector('[data-testid=manage-recipe]:enabled')"));
  assert.equal(await evaluate(`localStorage.getItem('${key}')`), stored);
  await select(sidebar + ' select', ' ');
  await select(sidebar + ' select', recipe.name);
  assert.equal(await count(), '10장 예약 검토');
  checks.push('direct character and cut choices prepare only their two repetitions; pairs, excluded cuts and saved recipe survive reselection');
  await click('[data-testid=recipe-scope] summary');
  await select(cut, '2');
  await click('[data-testid=manage-recipe]');
  await until(() => evaluate("!!document.querySelector('[data-testid=emotion-cuts] summary')"));
  await click('[data-testid=emotion-cuts] summary');
  await click('[data-testid=emotion-cuts] input[type=checkbox]');
  await click('[data-testid=emotion-cuts] button');
  await click('[data-testid=library-close]');
  await evaluate(`Array.from(document.querySelectorAll('${sidebar} button'))
    .find(button => button.textContent.trim() === '방금 추가한 컷 되돌리기').click()`);
  assert.equal(await count(), '10장 예약 검토');
  assert.equal(await evaluate("document.querySelector('[data-testid=recipe-scope] summary').textContent"), '이번 예약 범위 · 전체');
  assert.equal(await evaluate(`localStorage.getItem('${key}')`), stored);
  assert.equal(requests(), 0);
  checks.push('undoing an emotion edit returns to the full saved recipe with no previous scope');
};
