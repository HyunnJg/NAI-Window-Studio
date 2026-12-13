const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { dialog } = require('electron');

module.exports = async function verifyReleaseFlow({ phase, profile, contents, evaluate, click: press, fill, until, requestCount }) {
  const evidence = path.join(profile, 'release-flow.json');
  async function click(selector) {
    try {
      await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector + ':enabled')})`));
    } catch (error) { throw Error('Unavailable release-flow control: ' + selector, { cause: error }); }
    await press(selector);
  }
  async function value(expression) {
    const reply = await evaluate(expression);
    assert.ok(reply.ok, reply.code || reply.message);
    return reply.value;
  }
  const open = id => value(`window.electron.projects.open(${JSON.stringify(id)})`);
  const picks = id => value(`window.electron.projects.resultPicks(${JSON.stringify(id)})`);
  if (phase === 'release-reopen') {
    const expected = JSON.parse(fs.readFileSync(evidence, 'utf8'));
    assert.deepEqual((await open(expected.id)).project, expected.project);
    assert.deepEqual(await picks(expected.id), expected.picks);
    return;
  }

  const selectFolder = dialog.showOpenDialog;
  let folder = process.env.SDSTUDIO_FLOW_BACKUP;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  try {
    const preview = await value('window.electron.projects.inspectBackup()');
    const restored = await value(`window.electron.projects.restoreBackup(${JSON.stringify(preview.ticket)})`);
    const { id, scenes, images, selectedSceneId, name } = restored.project;
    assert.ok(images.length >= 2);
    const originalPicks = await picks(id);
    const shots = ['기쁨', '슬픔', '당황'].map((label, index) => ({
      id: `qa-shot-${index}`, name: label, draft: {
        family:'v5', prompt:['smile','sad','embarrassed'][index], negativePrompt:'', characters:[],
        placement:'auto', resolution:'portrait', seedMode:'fixed', seed:String(index + 100),
        steps:'23', guidance:'7', qualityTags:'standard', ucPreset:'heavy'
      }
    }));
    const content = { name, selectedSceneId, scenes: [...scenes, ...shots] };
    await value(`window.electron.projects.save(${JSON.stringify(id)},${JSON.stringify(restored.revision)},${JSON.stringify(content)})`);
    await click('[data-testid=project-list]');
    await click(`[data-project-open="${id}"]`);
    await until(() => evaluate(`!!document.querySelector('[data-queue-scene="qa-shot-2"]')`));
    assert.ok((await evaluate("window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)")).ok);
    for (const shot of shots) await click(`[data-queue-scene="${shot.id}"]`);
    await fill('#live-repeats', '2');
    await fill('#live-interval', '20');
    assert.equal(await evaluate("document.querySelector('[data-testid=prepare-live-queue]').textContent"), '선택한 씬 6장 예약 검토');
    await click('[data-testid=prepare-live-queue]');
    await until(() => evaluate("document.querySelectorAll('[data-testid=queue-confirm] li').length === 6"));
    const languages = require('./language-probe.cjs')({ contents, evaluate, click: press, until });
    const queue = () => value('window.electron.generation.queueStatus()').then(s => s.queue.items);
    const items = await queue();
    assert.equal(items.length, 6);
    for (const lang of ['en', 'ja', 'ko']) {
      await languages.change(lang);
      await until(() => evaluate("!document.querySelector('[data-testid=nai-auth-dialog]')"));
      assert.match(await evaluate("document.querySelector('[data-testid=queue-confirm] h3').innerText"),
        { en: /6 requests/, ja: /リクエスト6回/, ko: /총 6회/ }[lang]);
      assert.deepEqual(await queue(), items);
      assert.deepEqual(await picks(id), originalPicks);
    }
    assert.equal(requestCount(), 0);
    await click('[data-testid=send-live-queue]');
    await until(async () => (await open(id)).project.images.length === images.length + 1);
    await click('[data-testid=stop-live-queue]');
    await until(async () => {
      const {queue} = await value('window.electron.generation.queueStatus()');
      return queue?.stopped && !queue.running && queue.items.filter(item => item.status === 'done').length === 1;
    });
    const generated = (await open(id)).project.images.at(-1);
    const card = `[data-image-id="${generated.id}"]`;
    await until(() => evaluate(`!!document.querySelector('${card}')`));
    const ordered = await evaluate("Array.from(document.querySelectorAll('.connected-history [data-image-id]'), b => b.dataset.imageId)");
    assert.equal(ordered[0], generated.id);
    await click(`[data-image-id="${ordered[1]}"]`);
    await until(() => evaluate(`document.querySelector('[data-image-id="${ordered[1]}"]').getAttribute('aria-pressed') === 'true' && !!document.querySelector('.canvas-review-controls button[aria-pressed]:enabled')`));
    await evaluate(`(() => {
      const controls = document.querySelector('.canvas-review-controls');
      controls.focus();
      controls.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowLeft',bubbles:true,cancelable:true}));
    })()`);
    await until(() => evaluate(`document.querySelector('[data-testid=generated-seed]').textContent.includes('시드 ${generated.seed}')`));
    await until(() => evaluate(`document.querySelector('${card}').getAttribute('aria-pressed') === 'true' && !!document.querySelector('.canvas-review-controls button[aria-pressed=false]:enabled')`));
    await click('.canvas-review-controls button[aria-pressed]');
    await until(async () => (await picks(id)).includes(generated.id));
    await click('[data-testid=result-inpaint]');
    await until(() => evaluate("document.querySelector('.workspace-mask-editor fieldset')?.disabled === false"));
    await fill('#result-inpaint-prompt','embroidered sleeve');
    await require('./paint-mask-dot.cjs')(contents, evaluate);
    await evaluate("[...document.querySelectorAll('.workspace-mask-editor button')].find(b=>b.textContent.trim()==='부분 수정 1장 생성').click()");
    await until(async () => (await open(id)).project.images.length === images.length + 2);
    if (contents.debugger.isAttached()) contents.debugger.detach();
    const after = (await open(id)).project;
    const edited = after.images.at(-1);
    assert.deepEqual(after.images.slice(0,-2), images);
    assert.deepEqual(after.images.at(-2), generated);
    assert.equal(edited.draft.inpaintSource.sourceHash, generated.sha256);
    assert.equal(edited.sceneId, generated.sceneId);
    assert.notEqual(edited.sha256, generated.sha256);
    const selected = await picks(id);
    assert.deepEqual([...selected].sort(), [...originalPicks, generated.id].sort());
    folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'studio-cut-export-'));
    const output = await value('window.electron.imageConversion.folder()');
    const source = {projectId:id,imageId:generated.id,name:'selected-cut'};
    const options = { format:'webp',quality:85,method:4,lossless:true,compression:6,keepMetadata:false };
    const filename = await value(`window.electron.imageConversion.convert(${JSON.stringify(output.token)},${JSON.stringify(source)},${JSON.stringify(options)})`);
    const bytes = fs.readFileSync(path.join(folder, filename));
    assert.equal(bytes.toString('ascii',8,12),'WEBP');
    assert.deepEqual(await evaluate(`(async () => {
      const im = new Image(); im.src='data:image/webp;base64,${bytes.toString('base64')}'; await im.decode();
      return [im.naturalWidth, im.naturalHeight];
    })()`), [832,1216]);
    fs.unlinkSync(path.join(folder, filename));
    fs.rmdirSync(folder);
    assert.equal(requestCount(), 2);
    fs.writeFileSync(evidence, JSON.stringify({id, project:after, picks:selected}), {flag:'wx'});
  } finally { dialog.showOpenDialog = selectFolder; }
};
