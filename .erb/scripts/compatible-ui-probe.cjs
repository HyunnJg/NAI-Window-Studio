const assert = require('node:assert/strict');
const fs = require('node:fs');

// Called after the monthly summary in the isolated recipe profile. No real server is contacted.
module.exports = async ({ contents, evaluate, click, fill, until, checks }) => {
  const prefs = '.vibe-api-settings ';
  const field = name => prefs + '[data-testid=' + name + ']';
  const value = selector => evaluate("document.querySelector('" + selector + "').value");
  const select = (selector, id) => evaluate("(() => {const s=document.querySelector('" + selector +
    "');s.value='" + id + "';s.dispatchEvent(new Event('change',{bubbles:true}));})()");
  const profile = field('profile-select');
  await click('[data-testid=usage-months] summary');
  await select(prefs + '.vibe-model-fields select','compatible');
  await until(() => evaluate("!!document.querySelector('[data-testid=compatible-url]')"));
  assert.equal(await value(field('compatible-url')), 'http://127.0.0.1:11434/v1');
  assert.equal(await evaluate("!!document.querySelector('[data-testid=provider-key-settings]')"),false);
  await select(field('compatible-auth'), 'bearer');
  await until(() => evaluate("!!document.querySelector('[data-testid=provider-save]:enabled')"));
  const password = '[data-testid=provider-key-settings] input[type=password]';
  await fill(password, 'synthetic-dedicated-secret');
  await click('[data-testid=provider-save]');
  await until(() => evaluate("!!document.querySelector('[data-testid=provider-replace]:enabled')"));
  await click(field('catalog-load'));
  await until(() => evaluate("document.querySelector('.vp-catalog').textContent.includes('연결 성공')"));
  await select(field('vibe-model'),'mock-one:7b');
  await fill(field('compatible-url'), 'http://127.0.0.1:1234/v1');
  await until(() => evaluate("!!document.querySelector('[data-testid=provider-save]:enabled')"));
  assert.equal(await value(password), '');
  assert.equal(await value(field('vibe-model-id')), '');
  assert.equal(await evaluate("document.querySelector('.vp-catalog').textContent.includes('연결 성공')"),false);
  await click(field('lm-studio'));
  await click(field('catalog-load'));
  await until(() => evaluate("document.querySelector('.vp-catalog').textContent.includes('연결 성공')"));
  await select(field('vibe-model'), 'mock-two:7b');
  await click(prefs + '.vp-controls summary');
  await fill(field('profile-name'), '로컬 초안');
  await click(field('profile-save'));
  await until(() => evaluate("document.querySelector('[data-testid=profile-select]').value==='로컬 초안'"));
  await select(profile,'빠른 초안');
  await select(profile,'로컬 초안');
  await click(field('lm-studio'));
  assert.equal(await evaluate("document.querySelector('.vibe-api-settings .vp-controls summary').textContent"), '프로필 관리');
  assert.equal(await value(field('compatible-url')), 'http://127.0.0.1:1234/v1');
  assert.equal(await value(field('compatible-auth')), 'none');
  assert.equal(await value(field('vibe-model')), 'mock-two:7b');
  assert.match(await evaluate("document.querySelector('.vibe-api-settings [data-testid=vibe-model]').selectedOptions[0].textContent"), /저장한 모델/);
  assert.equal(await evaluate("JSON.stringify(localStorage).includes('synthetic-dedicated-secret')"),false);
  await click('[data-testid=nai-auth-dialog] header button');
  await click('[data-testid=open-vibe-editor]');
  await fill('[data-testid=cut-instruction]', '모의 초안');
  await click('[data-testid=catalog-load]');
  await until(() => evaluate("document.querySelector('.vp-catalog').textContent.includes('연결 성공')"));
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
    await new Promise(resolve => setTimeout(resolve, 180));
    fs.writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.compatible.png', (await contents.capturePage()).toPNG());
  }
  await select('[data-testid=vibe-model]', '');
  await fill('[data-testid=vibe-model-id]', 'mock-two:7b');
  assert.equal(await value('[data-testid=vibe-model-id]'), 'mock-two:7b');
  await click('[data-testid=request-vibe]');
  await until(() => evaluate("document.querySelector('[data-testid=recipe-assistant]').textContent.includes('모의 미소')"));
  await click('[data-testid=recipe-assistant] header button');
  checks.push('separate keys and lists for local endpoints, reopen a named profile and receive a text-only cut');
};
