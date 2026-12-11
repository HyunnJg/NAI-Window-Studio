// Synthetic loopback only; real renderer/preload/main/worker and profile-local filesystem.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {BrowserWindow,ipcMain}=require('electron');
module.exports=async({contents,evaluate,click,fill,until,checks,profile,requestCount})=>{
 const win=BrowserWindow.fromWebContents(contents);win.setContentSize(1400,950);await until(()=>evaluate('innerWidth===1400'));
 assert.equal((await evaluate("window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)")).ok,true);
 await click('[data-testid=project-list]');
 await fill('#workspace-project-name','Synthetic trash (이번 결과)');
 await click('[data-testid=project-dialog-close]');
 await fill('#live-prompt','synthetic illustration');
 await evaluate("(()=>{const e=document.querySelector('#live-seed-mode');e.value='fixed';e.dispatchEvent(new Event('change',{bubbles:true}));})()");await fill('#live-seed','42');
 const idle=()=>until(()=>evaluate("!document.querySelector('[data-testid=prepare-generation]').disabled"));
 await click('[data-testid=prepare-generation]');await until(()=>evaluate("document.querySelector('[data-testid=generated-png]')?.naturalWidth===2"));await idle();
 const id=(await evaluate('window.electron.projects.list()')).value[0].id;
 const snapshot=async()=>{const reply=await evaluate(`window.electron.projects.open('${id}')`);assert.equal(reply.ok,true);return reply.value;};
 const folder=path.join(profile,'projects-v1',id),trash=path.join(profile,'projects-v1','.trash',id);
 const firstId=(await snapshot()).project.images[0].id;
 await click('[data-testid=open-result-trash]');await until(()=>evaluate("document.querySelector('[data-testid=result-trash-dialog]')?.open"));assert.equal(await evaluate("!!document.querySelector('[data-testid=result-trash-dialog] [role=alert]')"),false);await click('[data-testid=result-trash-close]');
 await click('[data-testid=prepare-generation]');await until(()=>requestCount()===2);
 assert.equal((await evaluate(`window.electron.projects.trashProject('${id}')`)).code,'PROJECT_BUSY');
 assert.equal((await evaluate(`window.electron.projects.restoreProject('${id}')`)).code,'PROJECT_BUSY');
 assert.equal(await evaluate("document.querySelector('[data-testid=trash-result]').disabled"),true);
 await until(async()=> (await snapshot()).project.images.length===2);await idle();
 const before=await snapshot(), latest=before.project.images.at(-1),bytes=fs.readFileSync(path.join(folder,'images',latest.sha256+'.png'));
 assert.notEqual(firstId,latest.id);
 checks.push('two fixed-seed results have distinct IDs; main rejects project mutations while generation is in flight');
 const { dialog } = require('electron');
 const chooseFile = dialog.showSaveDialog;
 const exportDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sdstudio-gallery-smoke-'));
 const exported = path.join(exportDir,'selected.zip');
 try {
  let cancelled = false;
  dialog.showSaveDialog = async () => { cancelled = true; return {canceled:true}; };
  await until(()=>evaluate("!!document.querySelector('[data-testid=gallery-zip]:enabled')"));
  await click('[data-testid=gallery-zip]');
  await until(()=>evaluate("document.querySelector('[data-testid=zip-all]')?.checked"));
  assert.equal(await evaluate("document.querySelector('[data-testid=zip-picked]').disabled"), true);
  await click('[data-testid=zip-scene]');
  await click('[data-testid=zip-save]');
  await until(()=>cancelled && evaluate("document.querySelector('[data-testid=zip-scene]')?.checked && !document.querySelector('[data-testid=zip-save]').disabled"));
  await click('[data-testid=zip-close]');
  await until(()=>evaluate("document.activeElement.dataset.testid === 'gallery-zip'"));
  assert.deepEqual((await evaluate(`window.electron.projects.resultPicks('${id}')`)).value,[]);
  checks.push('direct ZIP defaults to all with no picks; cancelling the current scene save keeps its range without changing picks');
  dialog.showSaveDialog = async () => ({canceled:false,filePath:exported});
  await click('.gallery-export button[aria-pressed]');
  await click(`[data-image-id="${latest.id}"]`);
  await until(()=>evaluate("!document.querySelector('[data-testid=gallery-save]').disabled"));
  assert.equal(await evaluate("document.querySelector('[data-testid=gallery-save]').textContent"),'PNG 저장');
  await click(`[data-image-id="${before.project.images[0].id}"]`);
  await until(()=>evaluate("!document.querySelector('[data-testid=gallery-zip]').disabled"));
  await click('.gallery-export button[aria-pressed]');
  await until(()=>evaluate("document.querySelector('.gallery-export button[aria-pressed]').textContent.includes('(2)')"));
  await click('[data-testid=gallery-zip]');
  await until(()=>evaluate("document.querySelector('[data-testid=zip-picked]')?.checked"));
  assert.match(await evaluate("document.querySelector('[data-testid=zip-save]').textContent"), /2장/);
  await click('[data-testid=zip-save]');
  await until(()=>fs.existsSync(exported));
  const archive=await require('jszip').loadAsync(fs.readFileSync(exported),{checkCRC32:true});
  for(const [index, item] of Object.values(archive.files).entries()){
    const image=before.project.images[index];
    assert.ok(item.name.endsWith(image.id+'.png'));
    assert.deepEqual(await item.async('nodebuffer'),fs.readFileSync(path.join(folder,'images',image.sha256+'.png')));
  }
  assert.equal(Object.keys(archive.files).length,2);
  await until(()=>evaluate("!document.querySelector('[data-testid=result-zip]')"));
  await until(()=>evaluate("document.activeElement.dataset.testid === 'gallery-zip'"));
  const persistedPicks = await evaluate(`window.electron.projects.resultPicks('${id}')`);
  assert.deepEqual(persistedPicks.value,before.project.images.map(image=>image.id));
  checks.push('gallery selection exports two same-seed original PNG records through a native-save dialog stub');
 } finally { dialog.showSaveDialog=chooseFile;fs.rmSync(exportDir,{recursive:true,force:true}); }
 const gallery = '.workspace-result-scroll';
 const batch = '.workspace-image-picker[open]';
 const openBatch = async parent => {
   await click(parent + ' [data-testid=open-result-batch]');
   await until(() => evaluate("!!document.querySelector('.workspace-image-picker[open]')"));
   assert.equal(await evaluate("document.querySelector('[data-testid=apply-result-batch]').disabled"), true);
 };
 const moveBoth = async (parent, whilePending) => {
   await openBatch(parent);
   for (const item of before.project.images) await click(batch + ` [data-image-id="${item.id}"]`);
   await click(batch + ' [data-testid=apply-result-batch]');
   if (whilePending) await whilePending();
   await until(() => evaluate("!document.querySelector('.workspace-image-picker[open]')"));
   await idle();
 };
 await openBatch(gallery);
 await click(batch + ` [data-image-id="${firstId}"]`);
 await click(batch + ' header button');
 assert.equal((await snapshot()).revision, before.revision);
 await moveBoth(gallery);
 assert.equal((await snapshot()).project.trashedImageIds.length, 2);
 await click('[data-testid=undo-result-trash]');
 await until(async () => (await snapshot()).project.trashedImageIds.length === 0);
 await idle();
 await moveBoth(gallery);
 await click('[data-testid=open-result-trash]');
 const channel='workspace-project-image-deleted',handler=ipcMain._invokeHandlers.get(channel);
 let resumeRestore;
 const gate = new Promise(resolve => { resumeRestore = resolve; });
 ipcMain.removeHandler(channel);
 ipcMain.handle(channel, async (...args) => { await gate; return handler(...args); });
 try {
   await moveBoth('[data-testid=result-trash-dialog]', async () => {
     await until(() => evaluate("document.querySelector('.workspace-image-picker [role=status]').textContent.includes('원본 PNG를 확인하고 2장을 복원하는 중')"));
     assert.equal(await evaluate("document.querySelector('.workspace-image-picker header button').disabled"), true);
     resumeRestore();
   });
 } finally {
   resumeRestore();
   ipcMain.removeHandler(channel);
   ipcMain.handle(channel,handler);
 }
 await click('[data-testid=result-trash-close]');
 assert.deepEqual((await snapshot()).project.trashedImageIds, []);
 assert.deepEqual((await evaluate(`window.electron.projects.resultPicks('${id}')`)).value, before.project.images.map(image => image.id));
 checks.push('batch cancel, move, undo and restore preserve both original picks');
 const afterBatch = await snapshot();
 ipcMain.removeHandler(channel);ipcMain.handle(channel,async()=>({ok:false,code:'PROJECT_SERVICE_STOPPED'}));
 try {
  await click('[data-testid=trash-result]');await until(()=>evaluate("!!document.querySelector('[data-testid=restart-project-storage]')"));await idle();
  assert.equal((await snapshot()).revision,afterBatch.revision);assert.equal(await evaluate("document.querySelectorAll('[data-image-id]').length"),2);
  assert.equal(await evaluate("!!document.querySelector('[data-testid=project-dirty] [aria-label=저장됨]')"),false);
 } finally {ipcMain.removeHandler(channel);ipcMain.handle(channel,handler);}
 await click('[data-testid=project-save]');await until(()=>evaluate("!document.querySelector('[data-testid=restart-project-storage]') && !document.querySelector('[data-testid=project-save]').disabled"));
 checks.push('synthetic stopped-store reply preserves both results, suppresses the saved marker and exposes manual recovery; a successful explicit save clears the error');

 await click('.workspace-results-tray > summary');
 await click('[data-testid=trash-result]');await until(async()=> (await snapshot()).project.trashedImageIds?.includes(latest.id));await idle();
 assert.equal(await evaluate("document.querySelectorAll('[data-image-id]').length"),1);
 assert.deepEqual(fs.readFileSync(path.join(folder,'images',latest.sha256+'.png')),bytes);
 assert.equal(await evaluate("document.querySelector('.workspace-results-tray').open"), false);
 assert.equal(await evaluate("document.querySelector('[data-testid=canvas-undo-trash]').checkVisibility()"), true);
 await click('[data-testid=canvas-undo-trash]');await until(async()=> (await snapshot()).project.trashedImageIds.length===0);await idle();
 await click('.workspace-results-tray > summary');
 assert.equal(await evaluate("document.querySelectorAll('[data-image-id]').length"),2);
 await evaluate(`document.querySelector('[data-image-id="${latest.id}"]').scrollIntoView({block:'nearest'})`);await click(`[data-image-id="${latest.id}"]`);
 await click('[data-testid=trash-result]');await until(async()=> (await snapshot()).project.trashedImageIds.includes(latest.id));await idle();
 await click('[data-testid=open-result-trash]');await until(()=>evaluate("document.querySelector('[data-testid=result-trash-dialog]')?.open"));
 await until(()=>evaluate("document.querySelector('[data-testid=result-trash-dialog] img')?.naturalWidth===2"));
 await click(`[data-restore-result="${latest.id}"]`);await until(async()=> (await snapshot()).project.trashedImageIds.length===0);await idle();await click('[data-testid=result-trash-close]');
 assert.equal(requestCount(),2);
 checks.push('canvas trash removes only the visible record; immediate undo and persisted trash dialog restore originals without another request');
 const savedBytes=fs.readFileSync(path.join(folder,'project.json'));
 await fill('#live-prompt','unsaved synthetic draft');await click('[data-testid=project-list]');await until(()=>evaluate(`!!document.querySelector('[data-project-trash="${id}"]')`));
 await fill('.project-search','no-matching-synthetic-project');
 await until(()=>evaluate("document.querySelector('.project-list').children.length===0"));
 await fill('.project-search','Synthetic trash');
 await until(()=>evaluate(`!!document.querySelector('[data-project-open="${id}"]')`));
 assert.equal(await evaluate("!!document.querySelector('.project-row-actions summary')"), false);
 await click(`[data-project-history="${id}"]`);
 await until(()=>evaluate(`!!document.querySelector('[data-project-open="${id}"]').closest('article').querySelector('[aria-label="복구 이력"]')`));
 await click(`[data-project-history="${id}"]`);
 checks.push('filtering the picker hides unmatched projects and finds a saved project by name');
 await click(`[data-project-trash="${id}"]`);await click(`[data-project-trash-confirm="${id}"]`);await until(()=>evaluate("document.querySelector('[data-testid=project-confirm]')?.open"));
 await click('[data-testid=project-confirm-cancel]');assert.equal(fs.existsSync(folder),true);assert.equal(fs.existsSync(trash),false);
 await click(`[data-project-trash="${id}"]`);await click(`[data-project-trash-confirm="${id}"]`);await until(()=>evaluate("document.querySelector('[data-testid=project-confirm]')?.open"));await click('[data-testid=project-confirm-discard]');
 await until(()=>fs.existsSync(trash)&&!fs.existsSync(folder));await until(()=>evaluate("!!document.querySelector('[data-testid=undo-project-trash]')"));
 assert.deepEqual(fs.readFileSync(path.join(trash,'project.json')),savedBytes);assert.deepEqual(fs.readFileSync(path.join(trash,'images',latest.sha256+'.png')),bytes);
 await until(()=>evaluate("!document.querySelector('[data-testid=undo-project-trash]').disabled"));await click('[data-testid=undo-project-trash]');
 await until(()=>fs.existsSync(folder)&&!fs.existsSync(trash));await until(()=>evaluate("document.querySelector('[data-testid=generated-png]')?.naturalWidth===2"));await idle();
 assert.equal(await evaluate("document.querySelector('#live-prompt').value"),'synthetic illustration');
 checks.push('dirty project trash can be cancelled; explicit discard moves its intact directory, and undo restores/reopens the saved identity');
 await click('[data-testid=project-list]');await until(()=>evaluate(`!!document.querySelector('[data-project-trash="${id}"]')`));await click(`[data-project-trash="${id}"]`);await click(`[data-project-trash-confirm="${id}"]`);
 await until(()=>fs.existsSync(trash));await until(()=>evaluate("!document.querySelector('[data-testid=project-list]').disabled"));await click('[data-testid=project-list]');await click('[data-testid=project-trash-tab]');
 await until(()=>evaluate(`!!document.querySelector('[data-project-restore="${id}"]:enabled')`));
 await click(`[data-project-restore="${id}"]`);await until(()=>!fs.existsSync(trash));
 await until(()=>evaluate("!document.querySelector('[data-testid=project-active-tab]').disabled"));await click('[data-testid=project-active-tab]');await until(()=>evaluate(`!!document.querySelector('[data-project-open="${id}"]')`));await click(`[data-project-open="${id}"]`);
 await until(()=>evaluate("document.querySelector('[data-testid=generated-png]')?.naturalWidth===2"));await idle();
 await click('[data-testid=trash-result]');await until(async()=> (await snapshot()).project.trashedImageIds.length===1);await idle();
 await click('[data-testid=open-result-trash]');await until(()=>evaluate("document.querySelector('[data-testid=result-trash-dialog]')?.open"));
 await until(()=>evaluate("document.querySelector('[data-testid=result-trash-dialog] img')?.naturalWidth===2"));
 if(process.env.SDSTUDIO_TRASH_SCREENSHOT)fs.writeFileSync(process.env.SDSTUDIO_TRASH_SCREENSHOT,(await contents.capturePage()).toPNG());
 await click('[data-testid=result-trash-close]');assert.equal(requestCount(),2);
 const final=await snapshot();assert.equal(final.project.version,6);assert.equal(final.project.images.length,2);assert.equal(final.project.trashedImageIds.length,1);
 checks.push('project trash tab restores the original UUID without overwriting another project; hidden results remain v6 on disk for the next process');

 // Fill an isolated copy with metadata records sharing the existing synthetic PNG.
 const content = {name: 'Capacity fixture', scenes: final.project.scenes, selectedSceneId: final.project.selectedSceneId};
 const copy = await evaluate(`window.electron.projects.copy('${id}', '${final.revision}', ${JSON.stringify(content)})`);
 assert.equal(copy.ok, true);
 const full = copy.value.project;
 full.images = Array.from({length: 639}, () => ({...latest, id: require('node:crypto').randomUUID()}));
 full.trashedImageIds = full.images.slice(1).map(image => image.id);
 const manifest = path.join(profile, 'projects-v1', full.id, 'project.json');
 fs.writeFileSync(manifest, JSON.stringify(full, null, 2) + '\n');
 await click('[data-testid=project-list]');
 await until(() => evaluate(`!!document.querySelector('[data-project-open="${full.id}"]')`));
 await click(`[data-project-open="${full.id}"]`);
 await until(() => evaluate("document.querySelector('.connected-history-heading').innerText.includes('휴지통 638 / 640')"));
 await click('[data-queue-scene]');
 await fill('#live-repeats', '2');
 await click('[data-testid=prepare-live-queue]');
 await until(() => evaluate("document.querySelector('[data-testid=generation-status]').innerText.includes('640장') && document.querySelector('[data-testid=generation-capacity-copy]')?.disabled === false"));
 const beforeCopy = fs.readFileSync(manifest);
 await click('[data-testid=generation-capacity-copy]');
 await until(() => evaluate("!document.querySelector('[data-testid=generation-capacity-copy]') && document.querySelector('.connected-history-heading span').textContent.trim()==='0'"));
 const entries = (await evaluate('window.electron.projects.list()')).value;
 const continued = entries.find(entry => entry.name === content.name && entry.id !== full.id);
 assert.ok(continued);
 const fresh = (await evaluate(`window.electron.projects.open('${continued.id}')`)).value.project;
 assert.deepEqual(fresh.scenes, full.scenes);
 assert.equal(fresh.images.length, 0);
 assert.deepEqual(fs.readFileSync(manifest), beforeCopy);
 assert.equal(requestCount(), 2);
 checks.push('639 results including 638 trashed block two reservations; inline input-only continuation retains scenes, source bytes and request count');

 // Reopen the original capacity fixture, leaving the ordinary reopen fixture intact.
 await click('[data-testid=project-list]');
 await until(() => evaluate(`!!document.querySelector('[data-project-open="${full.id}"]')`));
 await click(`[data-project-open="${full.id}"]`);
 await until(() => evaluate("document.querySelector('.connected-history-heading').innerText.includes('휴지통 638 / 640')"));
 await until(() => evaluate("document.querySelector('#live-prompt')?.disabled === false"));
 await fill('#live-prompt','unsaved cleanup edit');
 await until(() => evaluate("document.querySelector('[data-testid=project-dirty]').textContent.includes('미저장')"));
 const orphan = require('../../src/__tests__/fixtures/nai/png.cjs').png(2, 1, Buffer.from('unused fixture'));
 const sha = require('node:crypto').createHash('sha256').update(orphan).digest('hex');
 const orphanPath = path.join(path.dirname(manifest),'images',sha + '.png');
 fs.writeFileSync(orphanPath,orphan);
 await click('[data-testid=open-result-trash]');
 await click('[data-testid=empty-result-trash]');
 await click('[data-testid=cancel-empty-result-trash]');
 assert.deepEqual(fs.readFileSync(manifest), beforeCopy);
 assert.ok(fs.existsSync(orphanPath));
 checks.push('cancelling empty keeps every hidden record and the orphan file');
 await click('[data-testid=empty-result-trash]');
 await click('[data-testid=confirm-empty-result-trash]');
 await until(() => evaluate("document.querySelector('[data-testid=result-trash-report]')?.textContent.includes('638개 확보')"));
 const receipt = await evaluate("document.querySelector('[data-testid=result-trash-report]').textContent");
 assert.ok(receipt.includes('PNG 파일 1개 정리') && receipt.includes(orphan.length + '바이트'));
 assert.equal(fs.existsSync(orphanPath),false);
 assert.equal(JSON.parse(fs.readFileSync(manifest)).images.length,1);
 assert.equal(await evaluate("document.querySelector('#live-prompt').value"),'unsaved cleanup edit');
 const oldRevision = require('node:crypto').createHash('sha256').update(beforeCopy).digest('hex');
 const recovered = await evaluate(`window.electron.projects.recover('${full.id}','${oldRevision}')`);
 assert.equal(recovered.ok,true);
 assert.equal(recovered.value.project.trashedImageIds.length,638);
 assert.equal(requestCount(),2);
 await click('[data-testid=result-trash-close]');
 assert.notEqual(JSON.parse(fs.readFileSync(manifest)).scenes[0].draft.prompt,'unsaved cleanup edit');
 await until(() => evaluate("document.querySelector('[data-testid=project-save]')?.disabled === false"));
 await click('[data-testid=project-save]');
 await until(() => JSON.parse(fs.readFileSync(manifest)).scenes.some(scene => scene.id === full.selectedSceneId && scene.draft.prompt === 'unsaved cleanup edit'));
 checks.push('empty frees 638 slots, reports exact orphan bytes, keeps unsaved input and restores the previous 639-result snapshot without another request');

 // Delete two cuts from a disposable copy. Both surviving records share their PNG.
 const cleanup = await evaluate(`window.electron.projects.copy('${id}', '${final.revision}', ${JSON.stringify({...content, name:'Batch removal fixture'})})`);
 assert.equal(cleanup.ok, true);
 const cuts = cleanup.value.project;
 const extraCut = () => ({...cuts.images[0], id:require('node:crypto').randomUUID()});
 const unpicked = extraCut(), trashed = extraCut();
 cuts.images.push(unpicked, trashed);
 cuts.trashedImageIds = [trashed.id];
 const cutFolder = path.join(profile, 'projects-v1', cuts.id);
 const cutFile = path.join(cutFolder, 'project.json');
 fs.writeFileSync(cutFile, JSON.stringify(cuts));
 await click('[data-testid=project-list]');
 await until(()=>evaluate(`!!document.querySelector('[data-project-open="${cuts.id}"]')`));
 await click(`[data-project-open="${cuts.id}"]`);
 await until(()=>evaluate("document.querySelector('.gallery-export button[aria-pressed]')?.textContent.includes('(2)')"));
 await openBatch(gallery);
 await click('[data-testid=batch-unpicked]');
 const rescued = batch + ` [data-image-id="${unpicked.id}"]`;
 const chooseAgain = async (from, to) => {
   await click(batch + ' nav button:first-child');
   await until(()=>evaluate(`document.querySelector('${rescued}:enabled')?.getAttribute('aria-pressed') === '${from}'`));
   await click(rescued);
   await until(()=>evaluate(`document.querySelector('${rescued}:enabled')?.getAttribute('aria-pressed') === '${to}'`));
   await click('[data-testid=picker-organize]');
   await until(()=>evaluate("!!document.querySelector('[data-testid=apply-result-batch]')"));
   assert.ok(await evaluate("document.querySelector('[data-testid=apply-result-batch]').disabled"));
   assert.ok(await evaluate("document.querySelector('[data-testid=batch-remove]').disabled"));
 };
 await chooseAgain(false, true);
 await chooseAgain(true, false);
 await click('[data-testid=batch-unpicked]');
 await click('[data-testid=batch-invert]');
 await until(()=>evaluate("document.querySelector('[data-testid=apply-result-batch]').textContent.includes('2장')"));
 await click('[data-testid=batch-invert]');
 await click(batch + ` [data-image-id="${cuts.images[1].id}"]`);
 assert.equal(await evaluate("document.querySelector('[data-testid=batch-unpicked]').textContent"), '미선별 컷 선택 (1장)');
 await click('[data-testid=batch-remove]');
 assert.match(await evaluate("document.querySelector('.workspace-image-picker [role=alert]').textContent"), /2장.*선별 1장/);
 assert.equal(await evaluate("document.querySelector('.batch-remove-confirm strong').textContent"), '선별 1장 포함');
 assert.equal(await evaluate("document.activeElement.dataset.testid"), 'batch-remove-cancel');
 // Use real hover styles, without changing the saved theme of the test profile.
 const submit = '[data-testid=batch-remove-confirm]';
 const point = await evaluate(`(() => {
   const r = document.querySelector('${submit}').getBoundingClientRect();
   return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) };
 })()`);
 contents.sendInputEvent({type:'mouseMove', ...point});
 await until(()=>evaluate(`document.querySelector('${submit}').matches(':hover')`));
 const ratios = await evaluate(`(() => {
   const root = document.querySelector('[data-workspace-theme]');
   const workspace = root.querySelector('.connected-workspace');
   const original = root.dataset.workspaceTheme;
   const light = workspace.classList.contains('pw-light');
   const pastel = root.getAttribute('data-pastel');
   const luminance = color => {
     const [r,g,b] = color.match(/[0-9]+/g).map(n => {
       const s = n/255;
       return s <= .04045 ? s/12.92 : ((s+.055)/1.055) ** 2.4;
     });
     return .2126*r + .7152*g + .0722*b;
   };
   try {
     return ['dark','neutral','light','blossom','sky','leaf'].map(theme => {
       root.dataset.workspaceTheme = theme;
       root.toggleAttribute('data-pastel', ['blossom','sky','leaf'].includes(theme));
       workspace.classList.toggle('pw-light', !['dark','neutral'].includes(theme));
       const style = getComputedStyle(document.querySelector('${submit}'));
       const fg = luminance(style.color), bg = luminance(style.backgroundColor);
       return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
     });
   } finally {
     root.dataset.workspaceTheme = original;
     if (pastel === null) root.removeAttribute('data-pastel');
     else root.setAttribute('data-pastel', pastel);
     workspace.classList.toggle('pw-light', light);
   }
 })()`);
 assert.ok(Math.min(...ratios) >= 4.5, 'hover contrast: ' + ratios.join(', '));
 await click('[data-testid=batch-remove-cancel]');
 assert.deepEqual(JSON.parse(fs.readFileSync(cutFile)).images, cuts.images);
 await click('[data-testid=batch-remove]');
 await click('[data-testid=batch-remove-confirm]');
 await until(()=>evaluate("document.querySelector('.workspace-image-picker [role=status]')?.textContent.includes('2장 영구 삭제 완료')"));
 await click('.workspace-image-picker nav button:first-child');
 assert.equal(await evaluate("document.querySelectorAll('.workspace-image-picker [data-image-id][aria-pressed=true]').length"), 1);
 await click(batch + ' header button');
 await until(()=>evaluate("!document.querySelector('.workspace-image-picker[open]')"));
 await idle();
 const remaining = (await evaluate(`window.electron.projects.open('${cuts.id}')`)).value.project;
 assert.deepEqual(remaining.images, [cuts.images[0], trashed]);
 assert.deepEqual(remaining.trashedImageIds, [trashed.id]);
 assert.deepEqual((await evaluate(`window.electron.projects.resultPicks('${cuts.id}')`)).value, [cuts.images[0].id]);
 assert.ok(fs.existsSync(path.join(cutFolder, 'images', unpicked.sha256 + '.png')));
 assert.equal(requestCount(), 2);
 checks.push('new picks leave cleanup and stay out after unpick; removal preserves the shared PNG, other pick and previous trash');

 // Export one scene without clearing the retained choice in another scene.
 const split = await evaluate(`window.electron.projects.copy('${id}', '${final.revision}', ${JSON.stringify({...content,name:'Scene picks fixture'})})`);
 assert.equal(split.ok,true);
 const sample = split.value.project;
 const other = {...sample.scenes[0], id:'synthetic-other', name:'다른 씬'};
 sample.scenes.push(other);
 sample.images[1].sceneId = other.id;
 sample.trashedImageIds = [];
 fs.writeFileSync(path.join(profile,'projects-v1',sample.id,'project.json'), JSON.stringify(sample));
 await click('[data-testid=project-list]');
 await until(()=>evaluate(`!!document.querySelector('[data-project-open="${sample.id}"]')`));
 await click(`[data-project-open="${sample.id}"]`);
 await until(()=>evaluate("document.querySelector('.gallery-export button[aria-pressed]')?.textContent.includes('(2)')"));
 await click('.gallery-export button[aria-pressed]');
 const filterScene = value => evaluate(`(() => {
   const select = document.querySelector('select[aria-label="선별할 씬"]');
   select.value = ${JSON.stringify(value)};
   select.dispatchEvent(new Event('change', {bubbles: true}));
 })()`);
 await filterScene('synthetic-other');
 await until(()=>evaluate("document.querySelectorAll('[data-image-id]').length===1"));
 assert.equal(await evaluate("document.querySelector('[data-testid=gallery-save]').textContent"),'PNG 저장');
 const singleDir=fs.mkdtempSync(path.join(require('os').tmpdir(),'sdstudio-pick-scope-'));
 try {
  const single=path.join(singleDir,'picked.zip');
  dialog.showSaveDialog=async()=>({canceled:false,filePath:single});
  await click('[data-testid=image-picker-open]');
  await click('[data-testid=picker-zip]');
  assert.match(await evaluate("document.querySelector('[data-testid=zip-save]').textContent"), /1장/);
  await click('[data-testid=zip-save]');
  await until(()=>fs.existsSync(single));
  const zip=await require('jszip').loadAsync(fs.readFileSync(single),{checkCRC32:true});
  assert.equal(Object.keys(zip.files).length,1);
  assert.deepEqual(await Object.values(zip.files)[0].async('nodebuffer'),fs.readFileSync(path.join(profile,'projects-v1',sample.id,'images',sample.images[1].sha256+'.png')));
  await until(()=>evaluate("!document.querySelector('[data-testid=result-zip]')"));
  await until(()=>evaluate("document.activeElement.dataset.testid === 'picker-zip'"));
  await click(batch + ' header button');
  assert.equal(await evaluate(`document.querySelector('select[aria-label="선별할 씬"]').value`), other.id);
  assert.deepEqual((await evaluate(`window.electron.projects.resultPicks('${sample.id}')`)).value,sample.images.map(i=>i.id));
 } finally { dialog.showSaveDialog=chooseFile;fs.rmSync(singleDir,{recursive:true,force:true}); }
 checks.push('single-cut ZIP preserves both durable picks and contains only the filtered scene PNG');

 // Two selected queue scenes, one visible pick left; prepare only the other scene.
 await click(`[data-queue-scene="${sample.scenes[0].id}"]`);
 await click('[data-queue-scene="synthetic-other"]');
 const missingButton = '[data-testid=prepare-unpicked]';
 assert.equal(await evaluate(`document.querySelector('${missingButton}').disabled`),true);
 await click(`[data-image-id="${sample.images[1].id}"]`);
 await until(()=>evaluate(`!document.querySelector('${missingButton}').disabled`));
 const filterDir = fs.mkdtempSync(path.join(require('os').tmpdir(),'sdstudio-zip-filter-'));
 try {
   const output = path.join(filterDir,'filtered.zip');
   dialog.showSaveDialog = async () => ({canceled:false,filePath:output});
   await click('[data-testid=gallery-zip]');
   await until(()=>evaluate("document.querySelector('[data-testid=zip-filtered]')?.checked"));
   await click('[data-testid=zip-save]');
   await until(()=>fs.existsSync(output) && evaluate("!document.querySelector('[data-testid=result-zip]')"));
   const files = Object.values((await require('jszip').loadAsync(fs.readFileSync(output),{checkCRC32:true})).files);
   assert.equal(files.length,1);
   assert.deepEqual(await files[0].async('nodebuffer'),fs.readFileSync(path.join(profile,'projects-v1',sample.id,'images',sample.images[1].sha256+'.png')));
 } finally { dialog.showSaveDialog=chooseFile;fs.rmSync(filterDir,{recursive:true,force:true}); }
 await filterScene('');
 await fill('#live-repeats','2');
 await click(missingButton);
 await until(()=>evaluate("!!document.querySelector('[data-testid=queue-confirm]')"));
 const plannedNames = await evaluate("Array.from(document.querySelectorAll('[data-testid=queue-confirm] li'),n=>n.textContent)");
 assert.equal(plannedNames.length,2);
 assert.ok(plannedNames.every(name=>name.startsWith(other.name+' · ')));
 assert.equal(requestCount(),2);
 await click('[data-testid=queue-confirm] button:last-of-type');
 await idle();

 // Cancel one confirmation, then delete only that result without entering the trash.
 const quick = '.result-card:has([data-image-id="' + sample.images[1].id + '"]) .quick-delete-button';
 await click(quick);
 assert.equal(await evaluate("document.querySelector('.quick-delete-button[data-confirming=true]').textContent"), '삭제?');
 await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
 assert.equal(await evaluate("!!document.querySelector('.quick-delete-button[data-confirming=true]')"), false);
 await click(quick);
 await click(quick);
 await until(() => evaluate("document.querySelectorAll('[data-image-id]').length === 1"));
 const direct = (await evaluate("window.electron.projects.open('" + sample.id + "')")).value.project;
 assert.deepEqual(direct.images.map(image => image.id), [sample.images[0].id]);
 assert.deepEqual(direct.trashedImageIds, []);
 assert.equal(requestCount(),2);
 checks.push('thumbnail confirmation cancels on Escape and removes just the intended cut without trash or another generation');

 // Two disposable projects share a name but have different contents.
 const twin = (await evaluate(`window.electron.projects.create(${JSON.stringify({...content, name:sample.name})})`)).value.project;
 for (let n = 0; n < 12; n++) {
   const extra = await evaluate(`window.electron.projects.create(${JSON.stringify({...content, name:'Scroll fixture ' + n})})`);
   assert.equal(extra.ok, true);
 }
 await click('[data-testid=project-list]');
 await until(()=>evaluate(`!!document.querySelector('[data-project-trash="${sample.id}"]')`));
 for (const [projectId, count] of [[sample.id, 1], [twin.id, 0]]) {
   const row = await evaluate(`document.querySelector('[data-project-open="${projectId}"]').textContent`);
   assert.ok(row.includes(sample.name) && row.includes('결과 ' + count + '장') && row.includes(projectId.slice(0,8)));
 }
 assert.equal(await evaluate(`(() => {
   const panel = document.querySelector('[data-testid=project-dialog]');
   panel.scrollTop = panel.scrollHeight;
   const rect = panel.querySelector('.project-batch').getBoundingClientRect();
   return panel.scrollTop > 0 && rect.top >= 0 && rect.bottom < innerHeight;
 })()`), true);
 const pair = [sample.id, twin.id];
 const toggleAll = '[data-testid=project-select-all]';
 const checked = () => evaluate("Array.from(document.querySelectorAll('[data-project-choice]:checked'), el => el.dataset.projectChoice)");
 await click(toggleAll);
 await fill('.project-search', sample.name);
 assert.deepEqual(await checked(), []);
 await click(toggleAll);
 assert.deepEqual((await checked()).sort(), [...pair].sort());
 await fill('.project-search', sample.name + ' ');
 assert.deepEqual((await checked()).sort(), [...pair].sort());
 await click(toggleAll);
 assert.deepEqual(await checked(), []);
 await click(toggleAll);
 await click('[data-testid=project-move-selection]');
 const moveWarning = await evaluate("document.querySelector('.project-delete-check').textContent");
 assert.ok(moveWarning.includes('현재 프로젝트') && pair.every(key => moveWarning.includes(key.slice(0,8))));
 await click('[data-testid=project-move-confirm]');
 await until(()=>evaluate("!!document.querySelector('[data-testid=project-trash-tab]:enabled') && !document.querySelector('[data-project-open]')"));
 assert.ok(pair.every(key => fs.existsSync(path.join(profile,'projects-v1','.trash',key))));
 assert.ok(fs.existsSync(folder));
 await click('[data-testid=project-trash-tab]');
 await until(()=>evaluate(`!!document.querySelector('[data-project-choice="${twin.id}"]')`));
 await fill('.project-search', twin.id);
 assert.equal(await evaluate("!!document.querySelector('[data-testid=project-empty-trash]')"), false);
 await click(toggleAll);
 assert.deepEqual(await checked(), [twin.id]);
 await fill('.project-search', '');
 assert.deepEqual(await checked(), []);
 await click('[data-testid=project-empty-trash]');
 assert.match(await evaluate("document.querySelector('.project-delete-check').textContent"), /2개/);
 await click('.project-delete-check button:first-of-type');
 await click(`[data-project-purge="${twin.id}"]`);
 assert.equal(await evaluate("document.querySelector('[data-testid=project-select-all]').disabled"), true);
 await click('.project-delete-check button:first-of-type');
 await click(toggleAll);
 assert.deepEqual((await checked()).sort(), [...pair].sort());
 checks.push('search-scoped selection resets on filter changes; a batch moves both matching projects and empty-trash confirmation can be cancelled');
 await click('[data-testid=project-restore-selection]');
 await until(()=>evaluate(`!document.querySelector('[data-project-choice="${twin.id}"]')`));
 for (const key of pair) {
   assert.ok(fs.existsSync(path.join(profile,'projects-v1',key,'project.json')));
   assert.equal((await evaluate(`window.electron.projects.trashProject('${key}')`)).ok,true);
 }
 await click('[aria-label="목록 새로 고침"]');
 await until(()=>evaluate(`!!document.querySelector('[data-project-choice="${twin.id}"]:enabled')`));
 await click(toggleAll);
 await click('[data-testid=project-purge-selection]');
 const warning = await evaluate("document.querySelector('.project-delete-check').textContent");
 assert.ok(warning.includes('2개') && pair.every(key => warning.includes(key.slice(0,8))));
 await click('.project-delete-check button:first-of-type');
 assert.ok(pair.every(key => fs.existsSync(path.join(profile,'projects-v1','.trash',key))));
 await click('[data-testid=project-purge-selection]');
 await click('[data-testid=project-purge-confirm]');
 await until(()=>evaluate(`!document.querySelector('[data-project-choice="${twin.id}"]')`));
 assert.equal((await evaluate('window.electron.projects.listTrash()')).value.some(p=>pair.includes(p.id)),false);
 assert.ok(fs.existsSync(folder));
 checks.push('same-name projects show distinct result counts and IDs; both restore together and purge only after reviewing both targets');

 // A locked second project stops the batch. Only the untouched rows stay checked.
 await click('[data-testid=project-active-tab]');
 await until(()=>evaluate("!!document.querySelector('[data-project-open]:enabled')"));
 await fill('.project-search', 'Scroll fixture');
 await click(toggleAll);
 const ordered = await checked();
 assert.equal(ordered.length, 12);
 const lock = path.join(profile, 'projects-v1', ordered[1], 'write.lock');
 fs.writeFileSync(lock, 'synthetic busy project', {flag:'wx'});
 await click('[data-testid=project-move-selection]');
 await click('[data-testid=project-move-confirm]');
 await until(()=>evaluate("!!document.querySelector('.project-batch [role=alert]')"));
 assert.match(await evaluate("document.querySelector('.project-batch').textContent"), /처리 1개 · 남은 대상 11개/);
 assert.deepEqual(await checked(), ordered.slice(1));
 assert.ok(fs.existsSync(lock) && fs.existsSync(folder));
 checks.push('a locked project stops the batch with counts and only the remaining projects checked');
};
