const assert = require('node:assert/strict');

module.exports = async ({ contents, evaluate, click, fill, until, checks, requests }) => {
  const select = async (selector, value) =>
    evaluate(`(() => {
    const s = document.querySelector(${JSON.stringify(selector)}); s.value = ${JSON.stringify(value)};
    s.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  assert.ok(
    (
      await evaluate(
        "window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)",
      )
    ).ok,
  );
  await select('#live-model', 'nai-diffusion-furry-3');
  await select('#live-size', 'custom');
  await fill('.connected-model-settings fieldset input', '640');
  await fill(
    '.connected-model-settings fieldset label:nth-of-type(2) input',
    '896',
  );
  await click('.connected-model-settings fieldset button');
  await click('[data-testid=open-wildcards]');
  assert.equal(await evaluate("!!document.querySelector('.workspace-pieces input[type=file]')"), false);
  await fill('[aria-label="조각 이름"]', 'art.coat');
  await click('[data-testid=piece-multi]');
  await fill('[aria-label="조각 내용"]', 'red coat\n \nblue coat\n');
  assert.match(await evaluate("document.querySelector('.workspace-pieces').textContent"), /빈 줄 2개 제외/);
  await click('[data-testid=save-scene-piece]');
  await select('[data-testid=piece-editor-key]', '');
  await fill('[aria-label="조각 이름"]', 'art.weather');
  await click('[data-testid=piece-multi]');
  await fill('[aria-label="조각 내용"]', '{rain|snow}\n \n');
  await click('[data-testid=save-scene-piece]');
  await until(() => evaluate("document.querySelector('[data-testid=piece-editor-key]').value === 'art.weather'"));
  assert.equal(await evaluate("document.querySelector('.workspace-pieces textarea').value"), '{rain|snow}');
  await click('[data-piece-insert="art.coat"]');
  await click('[data-piece-insert="art.weather"]');
  await click('[data-testid=library-close]');
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), '<art.coat>, <art.weather>');
  await select('#live-seed-mode', 'fixed');
  await fill('#live-seed', '7');
  assert.equal(await evaluate("!!document.querySelector('.pw-header [data-testid=open-wildcards]')"), false);
  assert.equal(await evaluate("!!document.querySelector('[data-testid=sidebar-scroll] [data-testid=open-wildcards]')"), true);
  const win = require('electron').BrowserWindow.fromWebContents(contents);
  const previousSize = win.getContentSize();
  win.setContentSize(1400, 620);
  await until(() => evaluate('innerWidth === 1400'));
  const point = await evaluate(`(() => {
    const list = document.querySelector('[data-testid=sidebar-scroll]');
    list.scrollTop = 0;
    const r = list.getBoundingClientRect();
    return {x: r.x + 3, y: r.y + r.height / 2, deltaY: list.scrollHeight, deltaX: 0};
  })()`);
  contents.debugger.attach('1.3');
  try {
    await contents.debugger.sendCommand('Input.dispatchMouseEvent', {type:'mouseWheel', ...point});
    await until(() => evaluate(`(() => {
      const list = document.querySelector('[data-testid=sidebar-scroll]');
      const btn = list.querySelector('[data-testid=prepare-wildcard-shots]');
      const r = btn.getBoundingClientRect();
      return list.scrollTop > 0 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === btn;
    })()`));
  } finally {
    contents.debugger.detach();
    win.setContentSize(...previousSize);
  }
  await click('[data-testid=prepare-wildcard-shots]');
  await until(() => evaluate("document.querySelectorAll('[data-testid=queue-confirm] li').length === 2"));
  const candidates = await evaluate("Array.from(document.querySelectorAll('[data-testid=queue-confirm] li'), li => li.textContent)");
  assert.match(candidates[0], /후보 1 · red coat · 시드 7/);
  assert.match(candidates[1], /후보 2 · blue coat · 시드 7/);
  await click('[data-testid=queue-confirm] > button:last-of-type');
  await until(() => evaluate("!document.querySelector('[data-testid=queue-confirm]') && !!document.querySelector('[data-testid=manage-recipe]:enabled')"));
  assert.equal(requests(), 0);
  checks.push('sidebar wildcard preview lists both coats in file order at the same fixed seed before transmission');
  const panel = '[data-testid=scene-recipe-editor]';
  const openEditor = async () => {
    await until(() => evaluate("!!document.querySelector('[data-testid=manage-recipe]:enabled')"));
    await click('[data-testid=manage-recipe]');
    await until(() => evaluate("!!document.querySelector('[data-testid=scene-recipe-editor]')"));
  };
  const closeEditor = () => click('[data-testid=library-close]');
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('[data-testid=scene-recipe] input'), input => input.id)"), ['recipe-repeats']);
  await openEditor();
  assert.equal(await evaluate("document.querySelector('[data-testid=manage-tab-recipes]').getAttribute('aria-pressed')"), 'true');
  await require('./recipe-layout-probe.cjs')(evaluate);
  await fill(panel + ' input', 'Recipe');
  const legacy = JSON.stringify([
    {
      name: 'Legacy',
      styleId: '',
      characterIds: [],
      situations: [{ name: 'old', setting: 'garden', emotion: 'smile' }],
    },
  ]);
  await evaluate(
    `localStorage.setItem('sdstudio.scene-recipes.v1', ${JSON.stringify(legacy)})`,
  );
  await click('[data-testid=save-recipe]');
  assert.equal(
    await evaluate("localStorage.getItem('sdstudio.scene-recipes.v1')"),
    legacy,
  );
  await select(panel + ' select', 'Legacy');
  await until(() =>
    evaluate(
      "document.querySelector('[data-testid=scene-recipe-editor] input').value==='Legacy'",
    ),
  );
  await select(panel + ' select', ' ');
  await until(() =>
    evaluate(
      "document.querySelector('[data-testid=scene-recipe-editor] input').value===''",
    ),
  );
  await select(panel + ' select', 'Recipe');
  await until(() =>
    evaluate(
      "document.querySelector('[data-testid=scene-recipe-editor] input').value==='Recipe'",
    ),
  );
  await closeEditor();
  checks.push('named recipe reloads from profile storage');
  await fill('#live-interval', '0');
  await fill('#recipe-repeats', '');
  assert.equal(await evaluate("document.querySelector('#live-repeats').value"), '');
  assert.equal(await evaluate("document.querySelector('[data-testid=prepare-recipe]').disabled"), true);
  await fill('#recipe-repeats', '2');
  assert.equal(await evaluate("document.querySelector('#live-repeats').value"), '2');
  const counts = () => evaluate("document.querySelector('[data-testid=recipe-scene-counts]')?.textContent");
  assert.match(await counts(), /새 씬 1개 · 기존 씬 0개 재사용.*전송을 취소해도 씬은 남습니다/);
  const beforeReview = await evaluate("document.querySelector('#live-scene').length");
  const recipeReady = () => until(() =>
    evaluate("!document.querySelector('[data-testid=queue-confirm]') && !!document.querySelector('[data-testid=prepare-recipe]:enabled')"),
  );
  await recipeReady();
  await click('[data-testid=prepare-recipe]');
  await until(() => evaluate("!!document.querySelector('[data-testid=queue-confirm]')"));
  assert.match(await evaluate("document.querySelector('[data-testid=live-queue-progress]').textContent"), /확인 대기 2건/);
  assert.ok(await evaluate("['add-scene','duplicate-scene'].every(id => document.querySelector('[data-testid=' + id + ']').disabled)"));
  await click('[data-testid=queue-confirm] button:last-of-type');
  await until(async () => (await counts())?.includes('새 씬 0개 · 기존 씬 1개 재사용'));
  assert.equal(await evaluate("document.querySelector('#live-scene').length"), beforeReview + 1);
  assert.equal(requests(), 0);
  assert.match(await evaluate("document.querySelector('[data-testid=live-queue-progress]').textContent"), /미전송 2건/);
  await recipeReady();
  await click('[data-testid=prepare-recipe]');
  await until(() =>
    evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
  );
  assert.ok(
    await evaluate(
      "document.querySelector('[data-testid=queue-confirm]').textContent.includes('같은 선택')",
    ),
  );
  assert.equal(requests(), 0);
  assert.equal(await evaluate("document.querySelector('#live-scene').length"), beforeReview + 1);
  checks.push(
    'recipe created a persisted scene and prepared two jobs without sending',
  );
  await click('[data-testid=send-live-queue]');
  await until(
    async () =>
      requests() === 2 &&
      (await evaluate(
        "document.querySelector('[data-testid=generation-status]').textContent.includes('완료')",
      )),
  );
  checks.push(
    'two V3 custom-size requests used the saved multi-line piece and resolved choice; both originals saved',
  );

  const edit = '[data-testid=result-director-tools]';
  await until(() => evaluate(`document.querySelector('${edit}')?.disabled === false`));
  await click(edit);
  await until(() => evaluate("document.querySelector('#director-title')?.textContent.includes('이미지 편집')"));
  await click('[data-testid=director-tools] header button');
  await click('[data-testid=open-image-converter]');
  assert.equal(await evaluate("document.querySelector('#image-converter-title').textContent"), '형식 변환');
  await click('[aria-labelledby=image-converter-title] header button');
  checks.push('image editing opens from the result and format conversion from the toolbar');

  await select('#live-model', 'nai-diffusion-5-full');
  await click('[data-testid=add-live-character]');
  await fill(
    '[data-character-prompt]',
    'silver hair\n\nnavy coat\n\nfolded arms',
  );
  const png = require('../../src/__tests__/fixtures/nai/png.cjs').png();
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(${JSON.stringify(Array.from(png))})],'synthetic.png',{type:'image/png'}));
    const picker = document.querySelector('[data-testid=metadata-file]');
    picker.files=transfer.files; picker.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await until(() =>
    evaluate("!!document.querySelector('[data-testid=image-use-variation]')"),
  );
  await click('[data-testid=image-use-variation]');
  await until(() =>
    evaluate("!!document.querySelector('[data-testid=reference-panel] img') && !document.querySelector('[data-testid=manage-recipe]').matches(':disabled')"),
  );
  await openEditor();
  await select(panel + ' select', ' ');
  await fill(panel + ' input', 'Named cuts');
  await click('[data-testid=add-recipe-cut]');
  await click('[data-testid=capture-cut]');
  assert.equal(
    await evaluate(
      "document.querySelector('[data-testid=scene-recipe-editor] textarea').value",
    ),
    'folded arms',
  );
  await fill(panel + ' textarea', 'at the desk, reading a letter');
  await fill(panel + ' input[inputmode=decimal]', '0.90');
  await click('[data-testid=save-recipe]');
  await select(panel + ' select', ' ');
  await select(panel + ' select', 'Named cuts');
  assert.equal(
    await evaluate(
      "document.querySelector('[data-testid=scene-recipe-editor] textarea').value",
    ),
    'at the desk, reading a letter',
  );
  await closeEditor();
  await click('[data-testid=prepare-recipe]');
  await until(() =>
    evaluate("!!document.querySelector('[data-testid=queue-confirm] li')"),
  );
  assert.ok(
    await evaluate(
      "Array.from(document.querySelectorAll('[data-testid=queue-confirm] li')).every(n=>n.textContent.includes('I2I 강도 0.9'))",
    ),
  );
  assert.equal(requests(), 2);
  checks.push(
    'legacy recipe stays readable; named cut, paragraph replacement and I2I strength reload into queue confirmation without a send',
  );
  await click('[data-testid=queue-confirm] button:last-of-type');
  await select('[data-testid=scene-recipe] select', ' ');
  await fill('#live-repeats', '1');
  await until(() => evaluate("!!document.querySelector('[data-testid=open-vibe-editor]:enabled')"));
  await click('[data-testid=open-vibe-editor]');
  const assistant = '[data-testid=recipe-assistant]';
  await until(() => evaluate("!!document.querySelector('[data-testid=cut-instruction]')"));
  await fill('[data-testid=cut-instruction]', '표정 세 컷, 각 두 장');
  await click('.vibe-shared-instruction summary');
  await fill('[data-testid=vibe-shared-instruction]', '인물의 얼굴과 복장 유지');
  const editorProvider = assistant + ' .vibe-model-fields select';
  await select(editorProvider, 'anthropic');
  assert.equal(await evaluate("document.querySelector('[data-testid=vibe-shared-instruction]').value"), '인물의 얼굴과 복장 유지');
  assert.equal(await evaluate("document.querySelector('[data-testid=cut-instruction]').value"), '표정 세 컷, 각 두 장');
  await select(editorProvider, 'gemini');
  await click(assistant + ' > fieldset > button');
  await click('.vibe-api-settings summary');
  const keys = '[data-testid=provider-key-settings]';
  const provider = '.vibe-api-settings .vibe-model-fields select';
  await select(provider, 'vertex');
  assert.equal(
    await evaluate(
      "document.querySelectorAll('.vibe-api-settings .vibe-model-fields select')[1].value",
    ),
    'gemini-3.8-flash',
  );
  await select(provider, 'vertexAccount');
  await until(() =>
    evaluate(
      "!document.querySelector('[data-testid=provider-key-settings]').disabled",
    ),
  );
  const privateKey = require('node:crypto')
    .generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' });
  const fixtureAccount = {
    project_id: 'smoke-project',
    client_email: 'smoke@smoke-project.iam.gserviceaccount.com',
    private_key: privateKey,
  };
  const savedAccount = async () => {
    await click('[data-testid=provider-save]');
    await until(() =>
      evaluate(
        "document.querySelector('[data-testid=provider-key-settings] [role=status]').textContent.includes('보관했습니다')",
      ),
    );
  };
  await fill(
    keys + ' textarea[name=json]',
    JSON.stringify({
      ...fixtureAccount,
      type: 'service_account',
      client_id: 'unused',
    }),
  );
  await savedAccount();
  assert.equal(await evaluate("!!document.querySelector('[name=json]')"), false);
  await click('[data-testid=provider-replace]');
  assert.equal(
    await evaluate("document.querySelector('[name=json]').value"),
    '',
  );
  await select(keys + ' select', 'fields');
  for (const [field, value] of Object.entries(fixtureAccount))
    await fill(keys + ' [name=' + field + ']', value);
  await savedAccount();
  assert.equal(await evaluate("!!document.querySelector('[name=private_key]')"), false);
  await click('[data-testid=provider-replace]');
  await select(keys + ' select', 'file');
  await evaluate(
    `(()=>{const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(JSON.stringify(fixtureAccount))}], 'synthetic.json'));document.querySelector('[name=file]').files=dt.files;})()`,
  );
  await savedAccount();
  assert.equal(
    await evaluate("JSON.stringify(localStorage).includes('PRIVATE KEY')"),
    false,
  );
  checks.push(
    'Vertex service-account JSON paste, minimal fields and file each save through the main process and clear the credential inputs',
  );
  await select(provider, 'openrouter');
  assert.match(
    await evaluate(
      "document.querySelector('[data-testid=provider-key-settings]').textContent",
    ),
    /Privacy 설정에서 무료 모델과 유료 모델/,
  );
  await select(provider, 'gemini');
  await until(() =>
    evaluate(
      "!document.querySelector('[data-testid=provider-key-settings]').disabled",
    ),
  );
  await fill(keys + ' input[type=password]', 'pst-synthetic-test-only');
  await click(keys + ' button');
  await until(() =>
    evaluate(
      "document.querySelector('[data-testid=provider-key-settings] [role=status]').textContent.includes('NovelAI')",
    ),
  );
  await fill(keys + ' input[type=password]', 'synthetic-gemini-key');
  await click(keys + ' button');
  await until(() =>
    evaluate(
      "document.querySelector('[data-testid=provider-key-settings]').textContent.includes('키 보관 중') && document.querySelector('#gemini-billing-notice').checkVisibility()",
    ),
  );
  const models =
    '.vibe-api-settings .vibe-model-fields label:nth-child(2) select';
  await select(models, 'gemini-3.8-flash');
  await select('.vibe-api-settings [aria-label="처리 등급"]', 'flex');
  await click('.vibe-api-settings .vibe-extra-body summary');
  const extra = '.vibe-api-settings [aria-label="추가 요청값 JSON"]';
  await fill(extra, '{"messages":[]}');
  assert.ok(
    await evaluate(
      "!!document.querySelector('.vibe-api-settings [role=alert]')",
    ),
  );
  await fill(extra, '{"generationConfig":{"topP":0.9}}');
  await select(models, 'gemini-4-carbon');
  assert.equal(
    await evaluate(
      'document.querySelector(\'.vibe-api-settings [aria-label="처리 등급"]\').value',
    ),
    '',
  );
  await select(models, 'gemini-3.8-flash');
  const prefs = '.vibe-api-settings ';
  const profileSelect = prefs + '[data-testid=profile-select]';
  const saveProfile = async name => {
    await click(prefs + '.vp-controls summary');
    await fill(prefs + '[data-testid=profile-name]', name);
    await click(prefs + '[data-testid=profile-save]');
    await until(() => evaluate("document.querySelector('" + profileSelect + "').value === '" + name + "'"));
  };
  await click(prefs + '[data-testid=catalog-load]');
  await until(() => evaluate("!!document.querySelector('.vibe-api-settings option[value=synthetic-vision]') || [...document.querySelectorAll('.vibe-api-settings option')].some(o=>o.value==='synthetic-vision')"));
  await click(prefs + '.vp-prices summary');
  const price = prefs + '[data-testid=rate-0]';
  const rateValue = (root, i) => evaluate("document.querySelector('" + root + " [data-testid=rate-" + i + "]').value");
  await fill(prefs + '[data-testid=rate-1]', '0.3');
  for (const value of ['0.0', '0.07', '0.075', '1.0', '1.05']) {
    await fill(price, value);
    assert.equal(await rateValue(prefs, 0), value);
    assert.equal(await rateValue(assistant, 0), String(Number(value)));
  }
  await fill(price, '');
  await select(prefs + '[aria-label="처리 등급"]', 'priority');
  assert.equal(await rateValue(prefs, 1), '0.3');
  const priceAlert = () => evaluate("document.querySelector('.vibe-api-settings').textContent.includes('입력과 출력 단가를 모두 확인하세요.')");
  assert.ok(await priceAlert());
  await select(prefs + '[aria-label="처리 등급"]', 'flex');
  await select(models, '');
  await fill(prefs + '.vibe-model-fields label:nth-child(3) input', 'sk-invalid-model');
  await fill(price, '1');
  await fill(prefs + '[data-testid=rate-1]', '4');
  assert.equal(await priceAlert(), false);
  await select(models, 'gemini-3.8-flash');
  assert.equal(await rateValue(prefs, 0), '1.05');
  await fill(prefs + '[data-testid=rate-0]', '1');
  await fill(prefs + '[data-testid=rate-1]', '4');
  await saveProfile('빠른 초안');
  await select(models, 'gemini-4-carbon');
  await select(prefs + '[aria-label="처리 등급"]', 'priority');
  await fill(extra, '{"generationConfig":{"topP":0.5}}');
  await saveProfile('정밀 설계');
  await select(profileSelect, '빠른 초안');
  assert.equal(await evaluate("document.querySelector('.vibe-api-settings .vibe-extra-body textarea').value"), '{"generationConfig":{"topP":0.9}}');
  await select(profileSelect, '정밀 설계');
  assert.equal(await evaluate("document.querySelector('.vibe-api-settings .vibe-extra-body textarea').value"), '{"generationConfig":{"topP":0.5}}');
  await select(profileSelect, '빠른 초안');
  assert.equal(await evaluate("document.querySelector('.vibe-api-settings [data-testid=rate-1]').value"), '4');
  await click(prefs + '.vibe-extra-body summary');
  await click(prefs + '.vp-prices summary');
  await click(prefs + '.vr-switch button:last-child');
  assert.equal(await evaluate("document.querySelector('.vibe-api-settings .vibe-extra-body textarea').value"), '');
  assert.equal(await evaluate("document.querySelector('.vibe-api-settings [data-testid=rate-1]').value"), '');
  await saveProfile('이미지 검수');
  await click(prefs + '.vr-switch button:first-child');
  assert.equal(await evaluate("document.querySelector('.vibe-api-settings [data-testid=profile-select]').value"), '빠른 초안');
  await until(() => evaluate("!!document.querySelector('[data-testid=probe-vibe]:enabled')"));
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
    await evaluate("document.querySelector('.vibe-api-settings').scrollIntoView()");
    await new Promise(resolve=>setTimeout(resolve, 200));
    require('node:fs').writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.settings.png', (await contents.capturePage()).toPNG());
  }
  checks.push('load models and switch named profiles without mixing tier, JSON or estimate rates');
  await click('[data-testid=probe-vibe]');
  await click('[data-testid=cancel-vibe]');
  await until(() =>
    evaluate(
      "document.querySelector('.vibe-api-settings').textContent.includes('요청을 취소했습니다.')",
    ),
  );
  // Closing settings while a second probe is pending must also free the request slot.
  await click('[data-testid=probe-vibe]');
  await click('[data-testid=nai-auth-dialog] header button');
  assert.equal(
    await evaluate(
      "document.querySelector('[data-testid=cut-instruction]').value",
    ),
    '표정 세 컷, 각 두 장',
  );
  await fill('[data-testid=cut-instruction]', '취소할 컷');
  await click('[data-testid=request-vibe]');
  await click('[data-testid=cancel-vibe]');
  await until(() =>
    evaluate(
      "/수신 중단 확인|전송 전 취소/.test(document.querySelector('[data-testid=recipe-assistant] [role=status]').textContent)",
    ),
  );
  assert.equal(
    await evaluate("!!document.querySelector('[data-testid=apply-vibe]')"),
    false,
  );
  await fill('[data-testid=cut-instruction]', '표정 세 컷, 각 두 장');
  await click('[data-testid=request-vibe]');
  await until(() =>
    evaluate(
      "document.querySelectorAll('[data-testid=recipe-assistant] li').length === 3",
    ),
  );
  const receipt = await evaluate("document.querySelector('[data-testid=vibe-receipt]').textContent");
  assert.match(receipt, /gemini-reported.*1000.*100.*80.*0\.0014/);
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
    require('node:fs').writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.usage.png', (await contents.capturePage()).toPNG());
  assert.equal(
    await evaluate("document.querySelector('#live-repeats').value"),
    '1',
  );
  await require('./vibe-journal-probe.cjs')({contents,evaluate,click,fill,until,checks,select});
  const target = '[data-testid=vibe-target]';
  const followUp = '[data-testid=vibe-follow-up]';
  const revision = '[data-testid=apply-vibe-revision]';
  const draftRows = () => evaluate("Array.from(document.querySelectorAll('[data-testid=recipe-assistant] li'), item => item.textContent)");
  const original = await draftRows();
  const revise = async text => {
    await fill(followUp, text);
    await click('[data-testid=request-vibe]');
    await until(() => evaluate("!!document.querySelector('[data-testid=apply-vibe-revision]:enabled')"));
  };
  await click('[data-testid=recipe-assistant] li:nth-child(2) button');
  assert.equal(await evaluate("document.querySelector('[data-testid=vibe-target]').value"), 'draft-2');
  await click('[data-testid=vibe-transfer] summary');
  await fill(followUp, '취소할 컷');
  const outgoing = await evaluate("document.querySelector('[data-testid=vibe-transfer]').textContent");
  assert.match(outgoing, /draft-2/);
  assert.match(outgoing, /취소할 컷/);
  assert.doesNotMatch(outgoing, /표정 세 컷|tense|relieved|art\.coat|courtyard/);
  await click('[data-testid=request-vibe]');
  await click('[data-testid=cancel-vibe]');
  await until(() => evaluate("/수신 중단 확인|전송 전 취소/.test(document.querySelector('[data-testid=recipe-assistant] [role=status]').textContent)"));
  assert.deepEqual(await draftRows(), original);
  await fill(followUp, '다른 컷');
  await click('[data-testid=request-vibe]');
  await until(() => evaluate("document.querySelector('[data-testid=recipe-assistant] [role=status]').textContent.includes('컷 형식')"));
  assert.deepEqual(await draftRows(), original);
  await revise('경고');
  const warning = await evaluate("document.querySelector('[data-testid=vibe-revision]').textContent");
  assert.match(warning, /중복 태그/);
  assert.match(warning, /강조 범위/);
  await require('./vibe-journal-probe.cjs').removeFromChild({evaluate,click,fill,until,checks,select});
  await click('[data-testid=vibe-revision] button:first-child');
  await until(() => evaluate("!!document.querySelector('[data-testid=thread-title]:enabled')"));
  assert.doesNotMatch(await evaluate("document.querySelector('.vj-panel').textContent"), /저장하지 못했습니다/);
  await click('[data-testid=vibe-journal] > summary');
  assert.deepEqual(await draftRows(), original);
  await select('[data-testid=vibe-scope]', 'both');
  assert.match(await evaluate("document.querySelector('[data-testid=vibe-transfer]').textContent"), /courtyard/);
  await revise('시선과 배경');
  assert.match(await evaluate("document.querySelector('.vibe-impact').textContent"), /1씬 × 2장 = 2장/);
  await click('[data-testid=vibe-include-setting]');
  await fill('[data-testid=vibe-after-emotion]', 'unsent local edit');
  await click('[data-testid=request-vibe]');
  await until(() => evaluate("document.querySelector('[data-testid=vibe-include-setting]')?.checked && document.querySelector('[data-testid=vibe-after-emotion]').value === 'looking away'"));
  await click('[data-testid=vibe-include-setting]');
  await click('[data-testid=vibe-include-emotion]');
  assert.equal(await evaluate("document.querySelector('[data-testid=apply-vibe-revision]').disabled"), true);
  await click('[data-testid=vibe-include-emotion]');
  await fill('[data-testid=vibe-after-emotion]', 'looking away, blue coat');
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
    await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    require('node:fs').writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT,
      (await contents.capturePage()).toPNG());
  }
  assert.deepEqual(await draftRows(), original);
  await click(revision);
  const partial = await draftRows();
  assert.match(partial[1], /courtyard/);
  assert.match(partial[1], /looking away, blue coat/);
  assert.doesNotMatch(partial[1], /sunset/);
  await select(target, 'draft-2');
  await select('[data-testid=vibe-scope]', 'both');
  await revise('두 항목 다시 수정');
  await click(revision);
  assert.match((await draftRows())[1], /sunset.*soft smile/);
  await click('[data-testid=undo-vibe-draft]');
  assert.deepEqual(await draftRows(), partial);
  await click('[data-testid=undo-vibe-draft]');
  assert.deepEqual(await draftRows(), original);
  assert.equal(await evaluate("!!document.querySelector('[data-testid=undo-vibe-draft]')"), false);
  await select(target, 'draft-2');
  await revise('시선 피하기');
  await select(target, 'draft-1');
  assert.equal(await evaluate("!!document.querySelector('[data-testid=apply-vibe-revision]')"), false);
  assert.deepEqual(await draftRows(), original);
  checks.push('two accepted fields undo as one response, another undo restores the previous draft, target switch retires a proposal');
  await select(target, 'draft-2');
  await revise('시선 피하기');
  assert.equal(await evaluate("!!document.querySelector('[data-testid=vibe-after-setting]')"), false);
  await click(revision);
  const edited = await draftRows();
  assert.match(edited[1], /courtyard/);
  assert.equal(edited[0], original[0]);
  assert.equal(edited[2], original[2]);
  assert.match(edited[1], /looking away/);
  assert.equal(await evaluate("document.querySelector('[data-testid=cut-instruction]').value"), '표정 세 컷, 각 두 장');
  assert.match(await evaluate("document.querySelector('[data-testid=recipe-assistant]').textContent"), /3컷 × 2장/);
  checks.push('one of two identically named draft shots revised after cancel and wrong ID, original order and repeats preserved');
  await fill('[data-testid=vibe-shared-instruction]', '다음 요청에는 배경도 유지');
  assert.ok(await evaluate("document.querySelector('[data-testid=recipe-assistant]').textContent.includes('다음 컷 요청부터 적용')"));
  assert.equal(await evaluate("document.querySelectorAll('[data-testid=recipe-assistant] li').length"), 3);
  await click('[data-testid=apply-vibe]');
  assert.equal(
    await evaluate("document.querySelector('#live-repeats').value"),
    '2',
  );
  await openEditor();
  await fill(panel + ' > fieldset > fieldset:last-of-type input[maxlength="120"]', '');
  assert.equal(await evaluate("!!document.querySelector('[data-testid=undo-recipe-answer]')"), false);
  await fill(
    panel + ' > fieldset > fieldset:last-of-type textarea',
    'relieved, soft smile',
  );
  await closeEditor();
  await click('[data-testid=open-vibe-editor]');
  await select(target, 'recipe-3');
  assert.match(await evaluate("document.querySelector('[data-testid=vibe-target]').selectedOptions[0].textContent"), /조합 3 · 이름 없는 컷/);
  await fill(followUp, '다른 컷');
  await click('[data-testid=request-vibe]');
  await until(() => evaluate("document.querySelector('[data-testid=recipe-assistant] [role=status]').textContent.includes('컷 형식')"));
  assert.match(await evaluate("document.querySelector('[data-testid=vibe-transfer]').textContent"), /relieved, soft smile/);
  await revise('마지막 컷 수정');
  assert.match(await evaluate("document.querySelector('[data-testid=vibe-revision]').textContent"), /조합 3 · 이름 없는 컷/);
  await click(revision);
  await openEditor();
  assert.equal(await evaluate("document.querySelector('" + panel + " > fieldset > fieldset:last-of-type textarea').value"), 'looking away');
  await click(panel + ' [data-testid=undo-recipe-answer]');
  assert.equal(await evaluate("document.querySelector('" + panel + " > fieldset > fieldset:last-of-type textarea').value"), 'relieved, soft smile');
  await closeEditor();
  checks.push('protected setting, discarded response, selective edit and undo preserve manual recipe text');
  await click('[data-testid=prepare-recipe]');
  await until(() =>
    evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
  );
  assert.match(
    await evaluate(
      "document.querySelector('[data-testid=prepare-recipe]').textContent",
    ),
    /6장/,
  );
  assert.equal(requests(), 2);
  checks.push(
    'Gemini key entry, three proposed cuts, explicit apply, editable character text and six-image queue review without extra generation',
  );
  await click('[data-testid=queue-confirm] button:last-of-type');
  await openEditor();
  await select(panel + ' select', 'Named cuts');
  await click('[data-testid=delete-recipe]');
  await click('[aria-label="조합 삭제 확인"] button:last-child');
  const stored = await evaluate(
    "JSON.parse(localStorage.getItem('sdstudio.scene-recipes.v2')).map(row => row.name)",
  );
  assert.ok(!stored.includes('Named cuts') && stored.includes('Legacy'));
  await closeEditor();
  const count = await evaluate("document.querySelector('#live-scene').length");
  await click('[data-testid=manage-scene]');
  await click('[data-testid=remove-scene]');
  await click('[data-testid=remove-scene-confirm]');
  assert.equal(
    await evaluate("document.querySelector('#live-scene').length"),
    count - 1,
  );
  checks.push(
    'removed one saved recipe and one workspace scene with confirmation',
  );

  assert.equal(await evaluate("!!document.querySelector('[data-testid=open-legacy-import]')"), false);
  await click('[data-testid=project-save]');
  await until(() =>
    evaluate(
      "!document.querySelector('[data-testid=project-dirty]').textContent.includes('미저장')",
    ),
  );
  const projects = await evaluate('window.electron.projects.list()');
  const manifest = require('node:path').join(
    process.env.SDSTUDIO_USER_DATA_DIR,
    'projects-v1',
    projects.value[0].id,
    'project.json',
  );
  const saved = JSON.parse(require('node:fs').readFileSync(manifest));
  assert.equal(saved.images.length, 2);
  assert.equal(saved.scenes.length, count - 1);
  checks.push('saved remaining scenes and both original results after removal');
  const sceneId = await evaluate("document.querySelector('#live-scene').value");
  await click('[data-testid=open-wildcards]');
  const openImport = () => click('[data-testid=open-wildcard-import]');
  await openImport();
  const json = JSON.stringify({ name: '인물', pieces: [{ name: '표정', prompt: ['soft smile', 'surprised, wide eyes'] }] });
  await fill('.wildcard-import textarea', '```json\n["smile",]\n```');
  await click('[data-testid=wildcard-preview]');
  assert.match(await evaluate("document.querySelector('.wildcard-import [role=alert]').textContent"), /2행 9열.*끝 쉼표/);
  await fill('.wildcard-import textarea', '```json\n' + json + '\n```');
  await click('[data-testid=wildcard-preview]');
  await until(() => evaluate("document.querySelector('.wildcard-choices').textContent.includes('후보 2개')"));
  await click('[data-testid=wildcard-apply]');
  await openImport();
  await evaluate(`(() => {
    const input = document.querySelector('.wildcard-import input[type=file]');
    const files = new DataTransfer();
    files.items.add(new File([${JSON.stringify(json)}], 'wildcards.json', {type:'application/json'}));
    input.files = files.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await until(() => evaluate("document.querySelector('.wildcard-choices')?.textContent.includes('기존 항목 교체')"));
  assert.ok(await evaluate("document.querySelector('[data-testid=wildcard-apply]').disabled"));
  await click('.wildcard-choices input');
  await click('[data-testid=wildcard-apply]');
  await click('[data-piece-insert="인물.표정"]');
  await click('[data-testid=library-close]');
  await click('[data-testid=project-save]');
  await until(() => evaluate("!document.querySelector('[data-testid=project-dirty]').textContent.includes('미저장')"));
  const updated = JSON.parse(require('node:fs').readFileSync(manifest));
  assert.ok(saved.scenes.some(s => s.id !== sceneId));
  assert.deepEqual(updated.scenes.filter(s => s.id !== sceneId), saved.scenes.filter(s => s.id !== sceneId));
  await click('[data-testid=project-list]');
  const reopen = '[data-project-open="' + projects.value[0].id + '"]';
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(reopen)})`));
  await click(reopen);
  await until(() => evaluate("document.querySelector('#live-prompt').value.includes('<인물.표정>')"));
  await click('[data-testid=open-wildcards]');
  await select('[data-testid=piece-editor-key]', '인물.표정');
  assert.equal(await evaluate("document.querySelector('.workspace-pieces textarea').value"), 'soft smile\nsurprised, wide eyes');
  await evaluate("Array.from(document.querySelectorAll('.workspace-pieces button')).find(b => b.textContent==='조각 삭제').click()");
  assert.ok(await evaluate("document.querySelector('.workspace-pieces [aria-label=\"조각 삭제 확인\"] button:last-child').disabled"));
  checks.push('pasted and file JSON share preview, duplicate defaults to skip, selected scene reopens with inserted wildcard and deletion guard');
  await click('[data-testid=library-close]');
  const beforeCreation = requests();
  const originalPrompt = await evaluate("document.querySelector('#live-prompt').value");
  await click('[data-testid=add-scene]');
  const blankId = await evaluate("document.querySelector('#live-scene').value");
  assert.notEqual(blankId, sceneId);
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), '');
  await select('#live-scene', sceneId);
  await fill('#live-prompt', originalPrompt + ', unsaved change');
  if (!await evaluate("document.querySelector('[data-testid=manage-scene]').parentElement.open"))
    await click('[data-testid=manage-scene]');
  await click('[data-testid=duplicate-scene]');
  const copyId = await evaluate("document.querySelector('#live-scene').value");
  assert.notEqual(copyId, sceneId);
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), originalPrompt + ', unsaved change');
  await fill('#live-prompt', 'only in the copy');
  await click('[data-testid=project-save]');
  await until(() => evaluate("!document.querySelector('[data-testid=project-dirty]').textContent.includes('미저장')"));
  await click('[data-testid=project-list]');
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(reopen)})`));
  await click(reopen);
  await until(() => evaluate("document.querySelector('#live-prompt').value === 'only in the copy'"));
  assert.equal(await evaluate("document.querySelector('#live-scene').value"), copyId);
  await select('#live-scene', sceneId);
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), originalPrompt + ', unsaved change');
  await select('#live-scene', blankId);
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), '');
  assert.deepEqual(JSON.parse(require('node:fs').readFileSync(manifest)).images, updated.images);
  assert.equal(requests(), beforeCreation);
  await click('[data-testid=project-save]');
  await until(() => evaluate("!!document.querySelector('[aria-label=저장됨]')"));
  checks.push('blank scene and independent copy reopen in the same project without generating images');

  await click('[data-testid=open-vibe-editor]');
  await click('[data-testid=vibe-review]');
  assert.equal(await evaluate("document.querySelector('.vibe-review [data-testid=profile-select]').value"), '이미지 검수');
  await click('[data-testid=review-base-1]');
  await click('[data-testid=review-target-2]');
  const previewReview = async () => {
    await click('[data-testid=review-prepare]');
    await until(() => evaluate("!!document.querySelector('[data-testid=review-pages] img')?.naturalWidth && !document.querySelector('[data-testid=review-send]').disabled"));
  };
  await previewReview();
  await click('[data-testid=review-cancel]');
  assert.match(await evaluate("document.querySelector('.vibe-review [role=alert]').textContent"), /전송 전 취소/);
  await click('[data-testid=review-target-2]');
  await evaluate(`(async () => {
    const transfer = new DataTransfer();
    const canvas = document.createElement('canvas');
    canvas.width = 300; canvas.height = 350;
    const ctx = canvas.getContext('2d');
    for (const color of ['#325e93','#ac5a45','#346096','#4b867b','#315f93','#90516b','#385997']) {
      ctx.fillStyle = '#f4eee3'; ctx.fillRect(0,0,300,350);
      ctx.fillStyle = color;
      ctx.fill(new Path2D('M 27 125 L 90 74 L 120 65 Q 150 120 180 65 L 210 74 L 273 125 L 228 200 L 208 186 L 218 285 L 82 285 L 92 186 L 72 200 Z'));
      ctx.fillStyle = '#263954'; ctx.fillRect(92,145,116,140);
      ctx.fillStyle = '#e9bb6c'; ctx.fillRect(92,207,116,12);
      transfer.items.add(new File([await new Promise(r => canvas.toBlob(r))], 'private-path.png', {type:'image/png'}));
    }
    const input = document.querySelector('.vr-file input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await until(() => evaluate("!!document.querySelector('[data-testid=review-base-3]')"));
  await click('[data-testid=review-base-3]');
  for (const n of [4, 5, 6, 7, 8, 9]) await click('[data-testid=review-target-' + n + ']');
  await fill('.vibe-review textarea[maxlength="1000"]', '소매 색 확인');
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
    await until(() => evaluate("document.querySelectorAll('.vr-cards img').length === 9"));
    require('node:fs').writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.selection.png',
      (await contents.capturePage()).toPNG());
  }
  await previewReview();
  assert.match(await evaluate("document.querySelector('[data-testid=review-progress]').textContent"),/1\/2/);
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
    await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    require('node:fs').writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.review.png',
      (await contents.capturePage()).toPNG());
  }
  await click('[data-testid=review-send]');
  await until(() => evaluate("!!document.querySelector('[data-testid=review-original-4]')"));
  assert.match(await evaluate("document.querySelector('[data-testid=review-progress]').textContent"),/2\/2/);
  assert.match(await evaluate("document.querySelector('.vr-finding').textContent"), /검수 근거 4/);
  await click('[data-testid=review-original-4]');
  await until(() => evaluate("document.querySelector('.vr-original img')?.naturalWidth === 300"));
  await click('[data-testid=review-back]');
  await click('[data-testid=review-only-4]');
  assert.match(await evaluate("document.querySelector('.vibe-review').textContent"), /비교 1\/24장/);
  await click('[data-testid=review-target-4]');
  await click('[data-testid=review-target-1]');
  await click('[data-testid=review-target-2]');
  await previewReview();
  await click('[data-testid=review-send]');
  await until(() => evaluate("!!document.querySelector('[data-testid=review-matches]:enabled')"));
  assert.equal(await evaluate("document.querySelectorAll('.vr-thumb svg image').length"), 2);
  const reviewedPicks = async () => (await evaluate(`window.electron.projects.resultPicks('${saved.id}')`)).value;
  const journal = '[data-testid=vibe-journal] > summary';
  await click(journal);
  await until(() => evaluate("!!document.querySelector('[data-testid=thread-title]:enabled')"));
  await fill('[data-testid=thread-title]', '검수 기록');
  assert.match(await evaluate("document.querySelector('.vj-item details').textContent"), /얼굴 · 복장/);
  await click('[data-testid=thread-save]');
  await until(() => evaluate("document.querySelectorAll('[data-testid=thread-list] option').length === 3"));
  await click(journal);
  assert.deepEqual(await reviewedPicks(), []);
  await click('[data-testid=review-matches]');
  assert.equal(await evaluate("document.querySelector('[data-testid=review-select-1]').checked"), true);
  await click('[data-testid=review-original-2]');
  await click('[data-testid=review-back]');
  await click('[data-testid=review-picker]');
  const pickerClose = '.workspace-image-picker[open] header button';
  await until(() => evaluate("!!document.querySelector('[data-testid=review-add-picks]:enabled')"));
  await click(pickerClose);
  assert.deepEqual(await reviewedPicks(), []);
  await click('[data-testid=review-picker]');
  await until(() => evaluate("!!document.querySelector('[data-testid=review-add-picks]:enabled')"));
  await evaluate("(() => {const b=document.querySelector('[data-testid=review-add-picks]');b.click(); b.click();})()");
  await until(() => evaluate("!document.querySelector('.workspace-image-picker[open]')"));
  assert.deepEqual(await reviewedPicks(), [saved.images[0].id]);
  await click(journal);
  await until(() => evaluate("!!document.querySelector('[data-testid=thread-list]:enabled')"));
  await select('[data-testid=thread-list]',await evaluate("document.querySelector('[data-testid=thread-list] option:nth-child(2)').value"));
  assert.match(await evaluate("document.querySelector('.vj-list').textContent"), /선별에 추가/);
  await evaluate("document.querySelectorAll('[data-testid=turn-fork]')[1].click()");
  const nested = '[data-testid=recipe-assistant] [data-testid=recipe-assistant]';
  await until(() => evaluate("!!document.querySelector('" + nested + " [data-testid=review-prepare]')"));
  assert.ok(await evaluate("document.querySelector('" + nested + " [data-testid=review-prepare]').disabled"));
  assert.equal(await evaluate("document.querySelectorAll('" + nested + " .vr-chosen').length"), 2);
  assert.equal(await evaluate("document.querySelector('" + nested + " .vr-file input').files.length"), 0);
  assert.equal(await evaluate("document.querySelector('" + nested + " [data-testid=review-send]')"), null);
  await click(nested + ' > header button');
  await until(() => evaluate("!!document.querySelector('[data-testid=thread-delete]:enabled')"));
  await click('[data-testid=thread-delete]');
  await click('[data-testid=thread-delete]');
  await until(() => evaluate("document.querySelectorAll('[data-testid=thread-list] option').length === 2"));
  await click(journal);
  assert.deepEqual(await reviewedPicks(), [saved.images[0].id]);
  checks.push('fork review without reusing attachments or send tickets, delete the saved log and retain human picks');
  await click('[data-testid=review-mask-2]');
  await until(() => evaluate("!!document.querySelector('.workspace-mask-editor[open] fieldset:enabled')"));
  assert.equal(await evaluate("document.querySelector('.workspace-mask-editor img').naturalWidth"), 640);
  await click('.workspace-mask-editor header button');
  await click('[data-testid=review-select-1]');
  await click('[data-testid=review-select-2]');
  assert.match(await evaluate("document.querySelector('[data-testid=review-retake]').textContent"), /1씬 × 2장 = 2장/);
  await click('.vr-actions [data-testid=compare-originals]');
  await until(() => evaluate("Array.from(document.querySelectorAll('.oc-stage img')).filter(img => img.naturalWidth > 0).length === 2"));
  await click('[data-testid=compare-in]');
  await click('[data-testid=compare-close]');
  await until(() => evaluate("document.activeElement.dataset.testid === 'compare-originals'"));
  assert.deepEqual(await reviewedPicks(), [saved.images[0].id]);
  assert.equal(await evaluate("document.querySelectorAll('.vr-finding input:checked').length"),2);
  checks.push('compare two original review results including a saved pick without applying the candidates');
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
    require('node:fs').writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.actions.png',
      (await contents.capturePage()).toPNG());
  await click('[data-testid=review-unpicked]');
  assert.equal(await evaluate("!!document.querySelector('[data-testid=review-retake]')"), false);
  await click('[data-testid=review-select-1]');
  await click('[data-testid=review-select-2]');
  const previewRetake = async () => {
    await click('[data-testid=review-retake]');
    await until(() => evaluate("!!document.querySelector('[data-testid=shot-preview][open]')"));
    assert.match(await evaluate("document.querySelector('.shot-stats').textContent"), /1씬 × 2회 · 2장/);
  };
  await previewRetake();
  await click('[data-testid=close-shot-preview]');
  assert.equal(await evaluate("!!document.querySelector('[data-testid=queue-confirm]')"), false);
  await previewRetake();
  await click('[data-testid=shot-review]');
  await until(() => evaluate("!!document.querySelector('[data-testid=queue-confirm]')"));
  assert.match(await evaluate("document.querySelector('[data-testid=queue-confirm] h3').textContent"), /총 2회/);
  await click('[data-testid=queue-confirm] button:last-of-type');
  await recipeReady();
  assert.deepEqual(await reviewedPicks(), [saved.images[0].id]);
  checks.push('review picks require confirmation, mask opens the original, two results from one scene preview two shots and cancel without generation');
  assert.deepEqual(JSON.parse(require('node:fs').readFileSync(manifest)).images, updated.images);
  assert.equal(requests(), beforeCreation);
  checks.push('preview saved results locally, cancel, review six explicit files in one sheet, open original and reselect by number');

  await fill('#live-prompt', 'sky');
  await fill('#live-negative', 'excluded');
  await click('[data-testid=open-vibe-editor]');
  await select(target, 'scene-1');
  await revise('저녁으로');
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), 'sky');
  await click(revision);
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), 'evening sky');
  assert.equal(await evaluate("document.querySelector('#live-negative').value"), 'excluded');
  await fill('#live-negative', 'manual UC');
  await click('[data-testid=undo-vibe-prompt]');
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), 'sky');
  assert.equal(await evaluate("document.querySelector('#live-negative').value"), 'manual UC');
  await click('[data-testid=open-vibe-editor]');
  await select(target, 'scene-1');
  await revise('저녁으로');
  await click(revision);
  await fill('#live-prompt', 'manual sky');
  assert.equal(await evaluate("!!document.querySelector('[data-testid=undo-vibe-prompt]')"), false);
  assert.equal(requests(), beforeCreation);
  await click('[data-testid=project-save]');
  await until(() => evaluate("!!document.querySelector('[aria-label=저장됨]')"));
  checks.push('explicit recipe and scene replacement, UC preserved, no generation');
  for (const count of ['-1', '2.5', '99', '', '3']) {
    await fill('#live-repeats', count);
    await click('[data-testid=open-vibe-editor]');
    await fill('[data-testid=cut-instruction]', '장수 미지정');
    await click('[data-testid=request-vibe]');
    await until(() => evaluate("!!document.querySelector('[data-testid=apply-vibe]')"));
    const summary = await evaluate("document.querySelector('[data-testid=recipe-assistant]').textContent");
    assert.match(summary, count === '3' ? /3컷 × 3장/ : /현재 반복 수 유지/);
    await click('[data-testid=recipe-assistant] header button');
  }
  checks.push('untitled recipe and scene edits accept blank names, draft count uses only valid panel repeats');
  await click('[data-testid=open-vibe-editor]');
  await fill('[data-testid=cut-instruction]', '모의 응답 유실');
  await click('[data-testid=request-vibe]');
  await until(()=>evaluate("document.querySelector('[data-testid=recipe-assistant] [role=status]').textContent.includes('결과 미확인')"));
  await click(journal);
  await until(()=>evaluate("!!document.querySelector('[data-testid=turn-fork]:enabled')"));
  await click('[data-testid=turn-fork]');
  await until(()=>evaluate("!!document.querySelector('.vj-branch details')"));
  assert.match(await evaluate("document.querySelector('.vj-branch').textContent"),/이 단계만 다시 검토/);
  assert.equal(await evaluate("document.querySelector('.vibe-editor .vibe-editor [data-testid=cut-instruction]').value"),'모의 응답 유실');
  await click('.vibe-editor .vibe-editor header button');
  await click('[data-testid=recipe-assistant] header button');
  assert.deepEqual(await reviewedPicks(),[saved.images[0].id]);
  checks.push('lost draft response leaves the saved pick and reopens only that step without a request');
  await click('[data-testid=project-list]');
  await click('[data-testid=project-new]');
  await until(() => evaluate("document.querySelector('#live-prompt').value === ''"));
  await fill('#live-prompt', 'sky');
  await click('[data-testid=open-vibe-editor]');
  await select(target, 'scene-1');
  await revise('저녁으로');
  await click(revision);
  await click('[data-testid=project-save]');
  await until(() => evaluate("!!document.querySelector('[aria-label=저장됨]')"));
  await click('[data-testid=undo-vibe-prompt]');
  assert.equal(await evaluate("document.querySelector('#live-prompt').value"), 'sky');
  await click('[data-testid=open-vibe-editor]');
  await select(target, 'scene-1');
  await revise('저녁으로');
  await click(revision);
  await click('[data-testid=project-list]');
  await click('[data-testid=project-new]');
  await until(() => evaluate("document.querySelector('#live-prompt').value === ''"));
  assert.equal(await evaluate("!!document.querySelector('[data-testid=undo-vibe-prompt]')"), false);
  checks.push('same-target response resets edits, first save keeps scene undo, new project drops it');

};
