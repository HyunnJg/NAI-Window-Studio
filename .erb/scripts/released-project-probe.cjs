const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function verifyReleasedProject(evaluate, mode) {
  const seed = mode === 'seed-release';
  const version = await evaluate("window.electron.ipcRenderer.invoke('get-version')");
  const baselineVersion = process.env.SDSTUDIO_TEST_RELEASE_VERSION;
  assert.ok(baselineVersion, 'Missing published baseline version');
  assert.equal(version, seed ? baselineVersion : require('../../package.json').version);
  const evidence = path.join(process.env.RUNNER_TEMP, 'released-project-snapshot.json');
  if (seed) {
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
      const saved = value(await projects.create({ name, scenes, selectedSceneId }));
      const canvas = document.createElement('canvas');
      canvas.width=128; canvas.height=128;
      const ctx=canvas.getContext('2d'); ctx.fillStyle='#376486'; ctx.fillRect(0,0,128,128);
      const png = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
      const {asset} = value(await generation.importReference(saved.project.id, saved.revision,
        new Uint8Array(await png.arrayBuffer()), 'reference', 'append'));
      scenes[1].draft.reference = {...asset,role:'character',strength:0.8,preferSameOutfit:true};
      const final = value(await projects.save(saved.project.id,saved.revision,{name,scenes,selectedSceneId}));
      const library = value(await promptLibrary.read());
      value(await promptLibrary.save(library.revision, {kind:'main',name:'검증 수채화',
        prompt:'watercolor, blue shadows',negativePrompt:'text',qualityTags:'none',ucPreset:'none'}));
      return {project:final.project, library:value(await promptLibrary.read())};
    })()`);
    fs.writeFileSync(evidence, JSON.stringify(snapshot), { flag: 'wx' });
    console.log(version + ' saved two scenes, a reference image and a Korean preset');
    return;
  }

  const expected = JSON.parse(fs.readFileSync(evidence, 'utf8'));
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
  console.log(version + ' opened the ' + baselineVersion + ' project from the project list; scene data, preset, fixed seed 0 and reference preview verified');
};
