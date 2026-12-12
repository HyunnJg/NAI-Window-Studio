const assert = require('node:assert/strict');
module.exports = async ({
  phase,
  evaluate,
  click,
  fill,
  until,
  checks,
  requests,
}) => {
  if (phase === 'scope-start') {
    assert.ok(
      (
        await evaluate(
          "window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)",
        )
      ).ok,
    );
    await fill('#live-prompt', 'synthetic portrait, {rain|sun}');
    await click('[data-testid=transparent-background]');
    await fill('#live-interval', '0');
    await fill('#live-repeats', '2');
    await click('[data-testid=manage-recipe]');
    await click('[data-testid=emotion-cuts] summary');
    for (const name of ['기쁨', '슬픔', '질투']) {
      await evaluate(`[...document.querySelectorAll('[data-testid=emotion-cuts] label')].find(label => label.textContent.includes(${JSON.stringify(name)})).querySelector('input').click()`);
    }
    await click('[data-testid=emotion-cuts] button');
    await click('[data-testid=library-close]');
    await click('[data-testid=prepare-recipe]');
    await until(() =>
      evaluate("!!document.querySelector('[data-testid=send-live-queue]')"),
    );
    assert.ok(await evaluate("document.querySelector('[data-testid=queue-confirm]').textContent.includes('투명 배경')"));
    await click('[data-testid=send-live-queue]');
    await until(
      async () =>
        requests() === 6 &&
        !(await evaluate('window.electron.generation.status()')).value.active,
    );
    const project = await evaluate(`(async () => {
      const api = window.electron.projects;
      const { id } = (await api.list()).value[0];
      return (await api.open(id)).value.project;
    })()`);
    const pick = '.canvas-review-controls button[aria-pressed]';
    for (const emotion of ['기쁨', '슬픔']) {
      const scene = project.scenes.find((s) => s.name.endsWith(emotion));
      const image = project.images.find((item) => item.sceneId === scene.id);
      const selector = JSON.stringify(`[data-image-id="${image.id}"]`);
      await until(() => evaluate(`!!document.querySelector(${selector})`));
      await evaluate(`document.querySelector(${selector}).dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))`);
      await until(() => evaluate(`document.activeElement.matches('.canvas-review-controls') &&
        document.querySelector('[data-testid=generated-seed]').textContent.includes('시드 ${image.seed}') &&
        document.querySelector('${pick}').matches(':enabled')`));
      await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'ㅔ', bubbles: true }))");
      await until(() => evaluate(`document.querySelector('${pick}').getAttribute('aria-pressed') === 'true'`));
    }
    await click('[data-testid=result-create-scene]');
    await until(() => evaluate("document.querySelector('#live-scene').selectedOptions[0].textContent.includes('슬픔 · 컷')"));
    const seed = await evaluate("document.querySelector('#live-seed').value");
    const status = await evaluate("document.querySelector('[data-testid=generation-status]').textContent");
    assert.ok(status.includes('시드 ' + seed + ' 고정') && status.includes('와일드카드'));
    assert.match(await evaluate("document.querySelector('#live-prompt').value"), /synthetic portrait, (rain|sun),/);
    assert.equal(requests(), 6);
    checks.push('picked two emotions from six cuts and restored sadness with the source name, resolved prompt and seed notice');
  } else {
    await click('[data-testid=project-list]');
    await until(() =>
      evaluate("!!document.querySelector('[data-project-open]')"),
    );
    await click('[data-project-open]');
    await until(() =>
      evaluate(
        "document.querySelectorAll('[data-queue-scene]:checked').length===3",
      ),
    );
    assert.match(await evaluate("document.querySelector('#live-scene').selectedOptions[0].textContent"), /슬픔 · 컷 \d+ · 시드 \d+/);
    const pickMode = '.gallery-primary-actions button[aria-pressed]';
    await until(() => evaluate(`document.querySelector('${pickMode}')?.matches(':enabled')`));
    assert.match(await evaluate(`document.querySelector('${pickMode}').textContent`), /\(2\)/);
    await click(pickMode);
    await until(() =>
      evaluate(
        "document.querySelector('[data-testid=prepare-unpicked]')?.textContent.includes('1개')",
      ),
    );
    assert.equal(requests(), 0);
    assert.ok(await evaluate("[...document.querySelectorAll('[aria-label=\"선별할 씬\"] option')].some(o=>o.textContent.includes('질투 · 생성 2장 · 선별 0장'))"));
    assert.ok((await evaluate("window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)")).ok);
    await click('[data-testid=prepare-unpicked]');
    await until(() => evaluate("!!document.querySelector('[data-testid=queue-confirm] li')"));
    assert.ok(await evaluate("[...document.querySelectorAll('[data-testid=queue-confirm] li')].every(row=>row.textContent.includes('질투'))"));
    assert.ok(await evaluate("document.querySelector('[data-testid=queue-confirm]').textContent.includes('투명 배경')"));
    await click('[data-testid=queue-confirm] > button:last-of-type');
    await until(() => evaluate("!document.querySelector('[data-testid=queue-confirm]')"));
    assert.equal(requests(), 0);
    checks.push(
      'new process offers only the one missing scene without reselecting or sending',
    );
    const project = await evaluate(`(async () => {
      const api = window.electron.projects;
      const { id } = (await api.list()).value[0];
      return (await api.open(id)).value.project;
    })()`);
    const sceneIds = project.scenes.map(scene => scene.id);
    const shotSceneIds = new Set(project.images.map(image => image.sceneId));
    assert.ok(sceneIds.some(id => shotSceneIds.has(id)) && sceneIds.some(id => !shotSceneIds.has(id)));
    await until(() => evaluate("!!document.querySelector('[data-testid=select-all-queue-scenes]:enabled')"));
    await click('[data-testid=select-all-queue-scenes]');
    assert.deepEqual(await evaluate("[...document.querySelectorAll('[data-queue-scene]:checked')].map(input => input.dataset.queueScene)"), sceneIds);
    await fill('#live-repeats', '2');
    await click('[data-testid=prepare-live-queue]');
    await until(() => evaluate("!!document.querySelector('[data-testid=queue-confirm] li')"));
    const reviewed = (await evaluate('window.electron.generation.queueStatus()')).value.queue;
    assert.deepEqual(reviewed.items.map(item => item.sceneId), [...sceneIds, ...sceneIds]);
    assert.equal(await evaluate("document.querySelectorAll('[data-testid=queue-confirm] li').length"), sceneIds.length * 2);
    await click('[data-testid=queue-confirm] > button:last-of-type');
    await until(() => evaluate("!document.querySelector('[data-testid=queue-confirm]')"));
    assert.equal(requests(), 0);
    checks.push('bulk selection includes photographed and unshot scenes in project order; reviewing two repeats sends no requests');
  }
};
