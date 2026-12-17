const assert = require('node:assert/strict');
const { pastelColors, checkResultToolbar } = require('./workspace-theme-probe.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function verifyReleasedProject(evaluate, mode, appPid) {
  const seed = mode === 'seed-release';
  // Only the migration fixture predates workspace update status.
  const version = seed
    ? await evaluate("window.electron.ipcRenderer.invoke('get-version')")
    : await evaluate("window.electron.updates.status().then(s => s.current)");
  const baselineVersion = process.env.SDSTUDIO_TEST_RELEASE_VERSION;
  assert.ok(baselineVersion, 'Missing published baseline version');
  const expectedVersion = { 'seed-release': process.env.SDSTUDIO_TEST_MIGRATION_VERSION,
    'copy-release': baselineVersion, 'open-release': require('../../package.json').version,
    'restore-release': require('../../package.json').version };
  assert.equal(version, expectedVersion[mode]);
  const evidence = path.join(process.env.RUNNER_TEMP, 'released-project-snapshot.json');
  if (seed) {
    // Import one synthetic V3 pick through the published app, without a generation request.
    const root = path.join(process.env.APPDATA, 'SDStudio-HyunnJg', 'SDStudio');
    const images = await evaluate(`(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 896;
      const ctx = canvas.getContext('2d');
      return ['#376486', '#935a36', '#517343', '#000000'].map((color, i) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (i === 3) {
          ctx.fillStyle = 'white';
          ctx.fillRect(160, 224, 320, 448);
        }
        return canvas.toDataURL('image/png').split(',')[1];
      });
    })()`);
    const paths = [
      'outs/ReleaseFixture/기쁨/pick.png',
      'outs/ReleaseFixture/저녁/dusk.png',
      'vibes/ReleaseFixture/source.png',
      'vibes/ReleaseFixture/mask.png',
    ];
    paths.forEach((relative, i) => {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.from(images[i], 'base64'), { flag: 'wx' });
    });
    fs.copyFileSync(path.join(root, paths[1]), path.join(root, 'outs/ReleaseFixture/기쁨/unpicked.png'), fs.constants.COPYFILE_EXCL);
    fs.mkdirSync(path.join(root, 'projects'), { recursive: true });
    fs.writeFileSync(path.join(root, 'projects', 'ReleaseFixture.json'), JSON.stringify({
      version: 1,
      scenes: {
        happy: { name: '기쁨', resolution: 'custom', resolutionWidth: 640,
          resolutionHeight: 896, slots: [[{ prompt: 'garden' }]], mains: ['pick.png', 'unpicked.png'] },
        dusk: { name: '저녁', resolution: 'custom', resolutionWidth: 640,
          resolutionHeight: 896, slots: [[{ prompt: '<조명.노을>' }]], mains: [] },
      },
      library: { 조명: { version: 1, name: '조명', pieces: [{ name: '노을', prompt: 'sunset' }] } },
      inpaints: { repair: { type: 'inpaint', name: '부분 수정', workflowType: 'SDInpaint',
        preset: { image: 'source.png', mask: 'mask.png', prompt: 'garden' } } },
    }), { flag: 'wx' });
    const snapshot = await evaluate(`(async () => {
      const { projects, generation, promptLibrary } = window.electron;
      const value = r => { if (!r.ok) throw Error(r.code); return r.value; };
      const name = '가을 작업실 · 설치 검증';
      const draft = { family:'v5', prompt:'harbor, golden light', negativePrompt:'text',
        characters:[], placement:'auto', resolution:'640x896', seedMode:'fixed',
        seed:'42', steps:'23', guidance:'7', qualityTags:'standard', ucPreset:'heavy' };
      const scenes = [
        { id:crypto.randomUUID(), name:'아침', draft },
        { id:crypto.randomUUID(), name:'저녁', draft:{...draft, prompt:'lighthouse, twilight', seed:'0'} },
      ];
      const selectedSceneId = scenes[1].id;
      const imported = value(await projects.copyLegacyScene('ReleaseFixture','happy',true));
      const saved = value(await projects.save(imported.project.id, imported.revision, { name, scenes, selectedSceneId }));
      const canvas = document.createElement('canvas');
      canvas.width=128; canvas.height=128;
      const ctx=canvas.getContext('2d'); ctx.fillStyle='#376486'; ctx.fillRect(0,0,128,128);
      const png = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
      const {asset} = value(await generation.importReference(saved.project.id, saved.revision,
        new Uint8Array(await png.arrayBuffer()), 'reference', 'append'));
      scenes[1].draft.reference = {...asset,role:'character',strength:0.8,preferSameOutfit:true};
      const final = value(await projects.save(saved.project.id,saved.revision,{name,scenes,selectedSceneId}));
      const unpicked = final.project.images.find(image => image.filename === 'unpicked.png');
      value(await projects.setResultPicks(final.project.id, final.revision, [unpicked.id], false));
      const library = value(await promptLibrary.read());
      value(await promptLibrary.save(library.revision, {kind:'main',name:'검증 수채화',
        prompt:'watercolor, blue shadows',negativePrompt:'text',qualityTags:'none',ucPreset:'none'}));
      value(await promptLibrary.save(value(await promptLibrary.read()).revision, {kind:'character', name:'단비',
        prompt:'teal jacket', negativePrompt:''}));
      const recipes = [{ name:'저녁 촬영', styleId:'', characterIds:[],
        situations:[{name:'저녁', setting:'garden', emotion:'smile'}] }];
      localStorage.setItem('sdstudio.scene-recipes.v2', JSON.stringify(recipes));
      return {project:final.project, library:value(await promptLibrary.read()), recipes,
        picks:value(await projects.resultPicks(final.project.id))};
    })()`);
    assert.equal(snapshot.project.images.length, 2);
    assert.deepEqual(snapshot.picks, [snapshot.project.images.find(img => img.filename === 'pick.png').id]);
    fs.writeFileSync(evidence, JSON.stringify(snapshot), { flag: 'wx' });
    console.log(version + ' saved two scenes, a reference image and a Korean preset');
    return;
  }

  const baselineEvidence = path.join(process.env.RUNNER_TEMP, 'released-workspace-copy.json');
  if (mode === 'copy-release') {
    const saved = await evaluate("window.electron.naiAuth.setToken('synthetic-upgrade-fixture',true)");
    assert.equal(saved.status?.storage, 'encrypted');
    const original = JSON.parse(fs.readFileSync(evidence, 'utf8'));
    const id = JSON.stringify(original.project.id);
    const opened = await evaluate(`window.electron.projects.open(${id})`);
    assert.deepEqual(opened.value.project, original.project);
    const { selectedSceneId, scenes } = original.project;
    const content = { name: baselineVersion + ' 작업실에서 저장한 사본', selectedSceneId, scenes };
    const copy = await evaluate(`window.electron.projects.copy(${id}, ${JSON.stringify(opened.value.revision)}, ${JSON.stringify(content)})`);
    assert.ok(copy.ok, copy.code);
    const project = copy.value.project;
    assert.notEqual(project.id, original.project.id);
    assert.deepEqual(project, { ...original.project, ...content, id: project.id });
    const picks = await evaluate(`window.electron.projects.resultPicks(${JSON.stringify(project.id)})`);
    assert.deepEqual(picks.value, original.picks);
    const style = original.library.entries.find(p => p.kind === 'main');
    const actor = original.library.entries.find(p => p.kind === 'character');
    const scene = project.scenes.find(s => s.id === project.selectedSceneId);
    const recipes = [{ ...original.recipes[0], styleId: style.id, characterIds: [actor.id],
      referenceByCharacter: { [actor.id]: scene.id + '/' + scene.draft.reference.id } }];
    await evaluate('localStorage.setItem("sdstudio.scene-recipes.v2",' + JSON.stringify(JSON.stringify(recipes)) + ')');
    fs.writeFileSync(baselineEvidence, JSON.stringify({ ...original, project, recipes }), { flag: 'wx' });
    console.log(version + ' created a workspace project with both original PNGs, the reference and the selected cut');
    return;
  }
  if (mode === 'open-release') {
    const checked = await evaluate("window.electron.naiAuth.check()");
    assert.equal(checked.status?.locallyReadable, true);
    assert.ok((await evaluate("window.electron.naiAuth.clear()")).ok);
    assert.equal((await evaluate("window.electron.updates.status()")).transfer.phase, 'idle');
  }
  const expected = JSON.parse(fs.readFileSync(baselineEvidence, 'utf8'));
  const backupFolder = path.join(process.env.RUNNER_TEMP, 'installed-workspace-backup');
  const backup = require('./installed-backup-probe.cjs');
  if (mode === 'restore-release') {
    await backup.restoreProject(evaluate, appPid, backupFolder, expected);
    await backup.prepareShot(evaluate, expected.recipes[0].name);
    await evaluate('document.querySelector("[data-testid=queue-confirm] > button:last-of-type").click()');
    await backup.workspaceUI(evaluate).wait('!document.querySelector("[data-testid=queue-confirm]")');
    console.log('Fresh profile opened the ' + baselineVersion + ' backup with the same picks, reference and recipe presets and prepared one shot.');
    return;
  }
  const id = JSON.stringify(expected.project.id);
  const selector = JSON.stringify(`[data-project-open="${expected.project.id}"]`);
  async function waitFor(expression) {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return;
      await delay(150);
    }
    throw Error('Installed workspace did not reach ' + expression);
  }
  await evaluate("document.querySelector('[data-testid=project-list]').click()");
  await waitFor(`!!document.querySelector(${selector})`);
  await evaluate(`document.querySelector(${selector}).click()`);
  await waitFor("document.querySelector('#live-scene')?.selectedOptions[0]?.textContent.includes('저녁') && document.querySelector('#live-prompt')?.value==='lighthouse, twilight'");
  await waitFor("document.querySelector('[data-testid=reference-card] img')?.naturalWidth > 0");
  assert.equal(await evaluate("document.querySelector('#live-seed').value"), '0');
  const project = await evaluate(`window.electron.projects.open(${id})`);
  assert.deepEqual(project.value.project, expected.project);
  const library = await evaluate('window.electron.promptLibrary.read()');
  assert.deepEqual(library.value, expected.library);
  assert.deepEqual(await evaluate(`window.electron.projects.resultPicks(${id}).then(r => r.value)`), expected.picks);
  assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('sdstudio.scene-recipes.v2'))"), expected.recipes);
  for (const [lang, title] of [['en', 'Preferences'], ['ja', '環境設定'], ['ko', '환경설정']]) {
    await click('[data-testid=open-api-settings]');
    await waitFor("!!document.querySelector('#workspace-language:enabled')");
    await evaluate(`(() => {
      const input = document.getElementById('workspace-language');
      input.value = '${lang}';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(`document.documentElement.lang === '${lang}' && document.querySelector('#settings-title')?.textContent === '${title}'`);
    assert.equal((await evaluate("window.electron.preferences.read()")).workspaceLanguage, lang);
    await click('[data-testid=nai-auth-dialog] header button');
    await waitFor("!document.querySelector('[data-testid=nai-auth-dialog]')");
    assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('sdstudio.scene-recipes.v2'))"), expected.recipes);
    assert.equal(await evaluate("document.querySelector('#live-prompt').value"), 'lighthouse, twilight');
    assert.equal(await evaluate("document.querySelector('#live-seed').value"), '0');
  }
  console.log('Verified saved recipes, prompt and seed after switching to English, Japanese and Korean.');
  await backup.exportProject(evaluate, appPid, backupFolder);
  await waitFor("Array.from(document.querySelectorAll('[data-testid=scene-recipe] option')).some(o=>o.textContent==='저녁 촬영')");
  async function click(selector) {
    const element = `document.querySelector(${JSON.stringify(selector)})`;
    await waitFor(`!!${element} && !${element}.disabled`);
    await evaluate(`${element}.click()`);
  }
  await click('[data-testid=manage-recipe]');
  await waitFor("!!document.querySelector('[data-testid=scene-recipe-editor]')");
  await evaluate(`(() => {
    const stored = document.querySelector('[data-testid=scene-recipe-editor] select');
    stored.value = ' ';
    stored.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('[data-testid=remove-recipe-row]')?.disabled === true");
  await require('./recipe-layout-probe.cjs')(evaluate);
  await evaluate(`(() => {
    const stored = document.querySelector('[data-testid=scene-recipe-editor] select');
    stored.value = '저녁 촬영';
    stored.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('[data-testid=scene-recipe-editor] input')?.value === '저녁 촬영'");
  await click('[data-testid=library-close]');
  await waitFor("document.querySelector('.connected-results .workspace-results-tray')?.open");
  await waitFor("!!document.querySelector('.workspace-result-scroll [data-image-id]')");
  await checkResultToolbar(evaluate, false);
  await click('.workspace-result-scroll .gallery-export button[aria-pressed]');
  await click('[data-testid=gallery-game-assets]');
  await click('.game-asset-coverage summary');
  await evaluate(`(() => {
    const input = document.querySelector('[data-testid^=game-asset-character-]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'단비');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await evaluate("Array.from(document.querySelectorAll('.game-asset-coverage label')).find(l=>l.textContent.trim()==='슬픔').querySelector('input').click()");
  await click('.missing-expression-draft summary');
  await click('[data-testid=copy-missing-recipe]');
  await click('[data-testid=game-asset-close]');
  await click('[data-testid=prepare-recipe]');
  await waitFor("document.querySelector('[data-testid=queue-confirm] ol')?.textContent.includes('단비 · 슬픔')");
  assert.equal(await evaluate("document.querySelectorAll('[data-testid=queue-confirm] li').length"), 1);
  await click('[data-testid=queue-confirm] > button:last-of-type');
  await waitFor("!document.querySelector('[data-testid=queue-confirm]')");
  await require('./installed-webp-probe.cjs')(evaluate, appPid,
    path.join(process.env.RUNNER_TEMP, 'selected-webp'), expected.project, expected.picks);
  const updateStatus = await evaluate('window.electron.updates.status()');
  assert.equal(updateStatus.current, version);
  assert.equal(updateStatus.automatic, false);
  for (const theme of ['blossom', 'sky', 'leaf']) {
    await click('[data-testid=open-api-settings]');
    await click('[data-testid=toggle-workspace-theme]');
    await click(`[data-theme-option="${theme}"]`);
    await waitFor(`!!document.querySelector('[data-workspace-theme="${theme}"] .pw-light')`);
    await click('[aria-label="환경설정 닫기"]');
    const canvasColor = await evaluate("getComputedStyle(document.querySelector('.connected-canvas')).backgroundColor");
    const hasResult = await evaluate("!!document.querySelector('.connected-canvas .connected-image')");
    assert.equal(canvasColor, pastelColors[theme][hasResult ? 'mat' : 'empty']);
    const config = await evaluate("window.electron.preferences.read()");
    assert.equal(config.workspaceTheme, theme);
    assert.equal(config.whiteMode, true);
  }
  console.log('Verified blossom, sky and leaf on the upgraded project with a themed canvas and saved preference.');
  assert.deepEqual((await evaluate(`window.electron.projects.open(${id})`)).value.project.images, expected.project.images);
  // Open a separate empty project so the restored images and their picks stay intact.
  const emptyScene = { id: 'empty', name: '빈 씬', draft: expected.project.scenes[0].draft };
  const empty = await evaluate(`window.electron.projects.create(${JSON.stringify({
    name: '결과 목록 확인', selectedSceneId: emptyScene.id, scenes: [emptyScene]
  })})`);
  assert.ok(empty.ok, empty.code);
  await click('[data-testid=project-list]');
  await click(`[data-project-open="${empty.value.project.id}"]`);
  await waitFor("!!document.querySelector('.connected-canvas .connected-empty') && !!document.querySelector('.workspace-result-scroll .connected-history-empty')");
  await checkResultToolbar(evaluate, true);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.connected-canvas')).backgroundColor"), pastelColors.leaf.empty);
  console.log('Verified right-aligned trash with saved cuts and a single-line message on the empty leaf canvas.');
  console.log('Restored the selected PNG and saved recipe; reviewed and cancelled one missing expression request.');
  console.log(version + ' opened the ' + baselineVersion + ' project from the project list; scene data, preset, fixed seed 0 and reference preview verified');
};
