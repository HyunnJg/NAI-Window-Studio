const assert = require('node:assert/strict');

module.exports = async ({ contents, evaluate, click, fill, until, checks, reopen, select }) => {
  const summary = '[data-testid=vibe-journal] > summary';
  const count = () => evaluate("document.querySelectorAll('[data-testid=thread-list] option').length");
  const entries = () => evaluate("document.querySelectorAll('.vj-item').length");
  const choose = async index => {
    await evaluate("(() => {const s=document.querySelector('[data-testid=thread-list]');s.selectedIndex=" +
      index + ";s.dispatchEvent(new Event('change',{bubbles:true}))})()");
    await until(() => evaluate("document.querySelector('[data-testid=thread-list]').selectedIndex===" + index));
  };
  if (reopen) {
    await click('[data-testid=open-vibe-editor]');
    assert.equal(await evaluate("!!document.querySelector('[data-testid=vibe-interrupted]')"),false);
    await click(summary);
    await until(async () => await count() === 1);
    assert.equal(await entries(),0);
    await click('[data-testid=recipe-assistant] header button');
    const projects = await evaluate('window.electron.projects.list()');
    let original;
    for (const project of projects.value) {
      const saved = await evaluate("window.electron.projects.vibeThreads(" + JSON.stringify(project.id) + ")");
      assert.ok(saved.ok);
      if (saved.value.length) {
        assert.equal(original,undefined);
        original = project.id;
      }
    }
    assert.ok(original);
    // Include a changed and a removed scene without changing the fixture or its edit history.
    assert.ok(await evaluate(`(async () => {
      const api = window.electron.projects;
      const id = ${JSON.stringify(original)};
      const {project,revision} = (await api.open(id)).value;
      const turns = (await api.vibeThreads(id)).value[0].turns;
      turns[0].sceneId = project.selectedSceneId;
      turns[0].sceneHash = '0'.repeat(64);
      turns[1].sceneId = 'missing-scene';
      return (await api.changeVibeThreads(id,revision,{op:'save',title:'이전 작업',turns})).ok;
    })()`));
    await click('[data-testid=project-list]');
    const open = '[data-project-open="' + original + '"]';
    await until(() => evaluate("!!document.querySelector(" + JSON.stringify(open) + ")"));
    await click(open);
    await until(() => evaluate("!document.querySelector('[data-testid=project-dialog][open]')"));
    await click('[data-testid=open-vibe-editor]');
    await until(()=>evaluate("!!document.querySelector('[data-testid=vibe-interrupted]')"));
    assert.match(await evaluate("document.querySelector('[data-testid=vibe-interrupted]').textContent"),/결과 미확인/);
    assert.equal(await evaluate("document.querySelector('[data-testid=cut-instruction]').value"),'');
    await click('[data-testid=vibe-interrupted] button');
    checks.push('unconfirmed stage is scoped to its project on restart and never restores an active request');
  }
  await click(summary);
  await until(() => evaluate("!!document.querySelector('[data-testid=thread-title]:enabled')"));
  if (reopen) {
    assert.equal(await entries(),0);
    await until(async () => await count() === 3);
    await choose(1);
    await until(() => evaluate("document.querySelector('.vj-list').textContent.includes('씬 내용이 변경되었습니다.')"));
    assert.match(await evaluate("document.querySelector('.vj-list').textContent"),/씬이 삭제되었습니다/);
    await click('[data-testid=thread-delete]');
    await click('[data-testid=thread-delete]');
    await until(async () => await count() === 2);
    await choose(1);
    assert.equal(await entries(),2);
    const text = await evaluate("document.querySelector('.vj-list').textContent");
    assert.match(text,/표정 세 컷, 각 두 장/);
    assert.doesNotMatch(text,/synthetic-gemini-key|다음 요청에는 배경도 유지|generationConfig/);
    await click(summary);
    checks.push('restart only restores the named snapshot, not later temporary requests or approvals');
    return;
  }
  await until(async () => await entries() === 2);
  const save = async (name, total) => {
    await fill('[data-testid=thread-title]', name);
    await click('[data-testid=thread-save]');
    await until(async () => await count() === total);
  };
  await save('안뜰에서 세 표정',2);
  await choose(1);
  const different = () => evaluate("document.querySelector('.vj-notes').textContent.includes('현재 모델 설정과 다릅니다.')");
  await select('[data-testid=profile-select]', '정밀 설계');
  await until(different);
  await select('[data-testid=profile-select]', '빠른 초안');
  await until(async () => !(await different()));
  checks.push('model mismatch follows both profile switches with the journal open');
  if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
    await evaluate("document.querySelector('[data-testid=recipe-assistant]').scrollTop = 0");
    await new Promise(resolve => setTimeout(resolve,200));
    require('node:fs').writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.journal.png',(await contents.capturePage()).toPNG());
  }
  await click('.vj-item > input');
  await save('한 건만 복제',3);
  await choose(1);
  assert.equal(await entries(),1);
  await click('[data-testid=thread-delete]');
  assert.equal(await count(),3);
  await click('[data-testid=thread-delete]');
  await until(async () => await count() === 2);
  await choose(1);
  const nested = '[data-testid=recipe-assistant] [data-testid=recipe-assistant]';
  for (const index of [0,1]) {
    await evaluate("document.querySelectorAll('[data-testid=turn-fork]')[" + index + "].click()");
    await until(() => evaluate("document.querySelectorAll('.vibe-editor[open]').length === 2"));
    assert.equal(await evaluate("document.querySelector('" + nested + " [data-testid=cut-instruction]').value"),
      index ? '표정 세 컷, 각 두 장' : '취소할 컷');
    assert.equal(await evaluate("document.querySelectorAll('" + nested + " li').length"),index ? 3 : 0);
    await fill(nested + ' [data-testid=cut-instruction]', '분기에만 남김');
    await click(nested + ' > header button');
    await until(() => evaluate("!!document.querySelector('[data-testid=thread-title]:enabled')"));
    assert.equal(await evaluate("document.querySelector('[data-testid=cut-instruction]').value"),'표정 세 컷, 각 두 장');
  }
  await click(summary);
  checks.push('save, selectively duplicate, delete and fork cancellation or proposal without replacing the original draft');
};

module.exports.removeFromChild = async ({evaluate,click,fill,until,checks,select}) => {
  const nested = '[data-testid=recipe-assistant] [data-testid=recipe-assistant]';
  const summary = ' [data-testid=vibe-journal] > summary';
  await click(summary);
  await until(() => evaluate("!!document.querySelector('[data-testid=thread-title]:enabled')"));
  await select('[data-testid=thread-list]','');
  await until(() => evaluate("document.querySelectorAll('.vj-item').length > 2"));
  assert.match(await evaluate("document.querySelector('.vj-item:last-child details').textContent"), /표정·동작만/);
  await fill('[data-testid=thread-title]','분기에서 삭제');
  await click('[data-testid=thread-save]');
  await until(() => evaluate("document.querySelectorAll('[data-testid=thread-list] option').length===3"));
  await click('[data-testid=turn-fork]');
  await until(() => evaluate("document.querySelectorAll('.vibe-editor[open]').length===2"));
  await click(nested + summary);
  const list = nested + ' [data-testid=thread-list]';
  await until(() => evaluate("document.querySelectorAll('" + list + " option').length===3"));
  await select(list,await evaluate("document.querySelector('" + list + "').options[1].value"));
  await click(nested + ' [data-testid=thread-delete]');
  await click(nested + ' [data-testid=thread-delete]');
  await until(() => evaluate("document.querySelectorAll('" + list + " option').length===2"));
  await click(nested + ' > header button');
  await until(() => evaluate("document.querySelectorAll('[data-testid=thread-list] option').length===2"));
  checks.push('a deletion in the branch removes the saved thread in its parent');
};
