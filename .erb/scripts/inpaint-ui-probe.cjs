const assert = require('node:assert/strict');
const { png } = require('../../src/__tests__/fixtures/nai/png.cjs');

module.exports = async ({
  contents,
  evaluate,
  click,
  fill,
  until,
  checks,
  requestCount,
}) => {
  assert.ok(
    (
      await evaluate(
        "window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)",
      )
    ).ok,
  );
  await evaluate(
    "(()=>{const s=document.querySelector('#live-model');s.value='nai-diffusion-3';s.dispatchEvent(new Event('change',{bubbles:true}));})()",
  );
  await fill('#live-prompt', 'synthetic garden');
  await evaluate(
    `(()=>{const d=new DataTransfer();d.items.add(new File([new Uint8Array(${JSON.stringify([...png()])})],'source.png',{type:'image/png'}));const el=document.querySelector('[data-testid=metadata-file]');el.files=d.files;el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
  await click('[data-testid=image-use-inpaint]');
  const canvas = '.workspace-mask-editor canvas';
  await until(() =>
    evaluate(
      "document.querySelector('.mask-stage img')?.naturalWidth > 0 && !document.querySelector('.workspace-mask-editor fieldset').disabled",
    ),
  );
  async function button(label) {
    await until(() =>
      evaluate(`(() => {
        const scope = document.querySelector('.workspace-mask-editor[open]') ?? document;
        const target = [...scope.querySelectorAll('button:enabled')]
          .find(b => b.textContent.trim() === ${JSON.stringify(label)});
        if (!target) return false;
        target.click();
        return true;
      })()`),
    );
  }
  async function dot() {
    const at = await evaluate(
      `(async () => {
        const surface = document.querySelector('${canvas}');
        surface.scrollIntoView({block:'center', behavior:'instant'});
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const bounds = surface.getBoundingClientRect();
        const x = bounds.x + bounds.width / 2;
        const y = bounds.y + bounds.height / 2;
        return {x, y, target:document.elementFromPoint(x,y)?.tagName};
      })()`,
    );
    assert.equal(at.target, 'CANVAS', JSON.stringify(at));
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
    await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: at.x, y: at.y,
    });
    for (const type of ['mousePressed', 'mouseReleased'])
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type,
        x: at.x,
        y: at.y,
        button: 'left',
        clickCount: 1,
      });
  }
  const alpha = () =>
    evaluate(
      `(()=>{const c=document.querySelector('${canvas}');return c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data[3]})()`,
    );
  await button('마스크 적용');
  await until(() =>
    evaluate(
      "document.querySelector('.workspace-mask-editor [role=status]').textContent.includes('칠하세요')",
    ),
  );
  await dot();
  await until(async () => (await alpha()) === 255);
  await button('지우개');
  await until(() => evaluate(
    "document.querySelector('.mask-tools button[aria-pressed=true]')?.textContent === '지우개'",
  ));
  await dot();
  await until(async () => (await alpha()) === 0);
  await button('되돌리기');
  assert.equal(await alpha(), 255);
  await button('마스크 적용');
  await until(() =>
    evaluate("!document.querySelector('.workspace-mask-editor')"),
  );
  await button('마스크 다시 편집');
  await until(() =>
    evaluate(
      "document.querySelector('.workspace-mask-editor fieldset')?.disabled===false",
    ),
  );
  assert.equal(await alpha(), 255);
  await evaluate(
    "document.querySelector('.workspace-mask-editor header button').click()",
  );
  assert.equal(requestCount(), 0);
  await fill('#live-steps', '29');
  await click('[data-testid=prepare-generation]');
  await until(()=>evaluate("!!document.querySelector('[data-testid=send-high-steps]')"));
  await click('[data-testid=send-high-steps]');
  await until(() =>
    evaluate(
      "document.querySelector('[data-testid=generated-png]')?.naturalWidth===128",
    ),
  );
  assert.equal(requestCount(), 1);
  await until(()=>evaluate("!document.querySelector('[data-testid=project-save]').disabled"));
  await click('[data-testid=project-save]');
  await until(()=>evaluate("!document.querySelector('[data-testid=project-dirty]').textContent.includes('미저장')"));
  checks.push(
    'empty mask blocked, brush, eraser, undo, saved mask reopened and one V3 infill result saved',
  );
  await click('[data-testid=add-scene]');
  await fill('#live-prompt', 'other scene');
  await click('[data-testid=project-save]');
  await until(()=>evaluate("!document.querySelector('[data-testid=project-dirty]').textContent.includes('미저장')"));
  const snapshot = () => evaluate(`(async () => {
    const row = (await window.electron.projects.list()).value[0];
    return (await window.electron.projects.open(row.id)).value;
  })()`);
  const before = await snapshot();
  const original = before.project.images[0];
  assert.notEqual(before.project.selectedSceneId, original.sceneId);
  await click('[data-testid=result-inpaint]');
  await until(()=>evaluate("document.querySelector('#result-inpaint-prompt')?.value === 'synthetic garden'"));
  await fill('#result-inpaint-prompt', 'discarded prompt');
  await dot();
  await evaluate("document.querySelector('.workspace-mask-editor header button').click()");
  assert.equal((await snapshot()).revision, before.revision);
  assert.equal(requestCount(), 1);
  await click('[data-testid=result-inpaint]');
  await until(()=>evaluate("document.querySelector('.workspace-mask-editor fieldset')?.disabled === false"));
  assert.equal(await alpha(), 0);
  await fill('#result-inpaint-prompt', 'embroidered sleeve');
  await dot();
  await button('부분 수정 1장 생성');
  await until(()=>evaluate("!!document.querySelector('[data-testid=cancel-high-steps]')"));
  await click('[data-testid=cancel-high-steps]');
  await until(()=>evaluate("document.querySelector('.workspace-mask-editor fieldset')?.disabled === false"));
  assert.equal(await alpha(), 255);
  assert.equal(await evaluate("document.querySelector('#result-inpaint-prompt').value"), 'embroidered sleeve');
  assert.equal(requestCount(), 1);
  await button('부분 수정 1장 생성');
  await until(()=>evaluate("!!document.querySelector('[data-testid=send-high-steps]')"));
  await click('[data-testid=send-high-steps]');
  await until(async () => (await snapshot()).project.images.length === 2);
  const after = (await snapshot()).project;
  assert.deepEqual(after.scenes, before.project.scenes);
  assert.equal(after.selectedSceneId, before.project.selectedSceneId);
  assert.deepEqual(after.images[0], original);
  assert.equal(after.images[1].sceneId, original.sceneId);
  assert.notEqual(after.images[1].sha256, original.sha256);
  assert.equal(after.images[1].draft.inpaintSource.sourceHash, original.sha256);
  assert.equal(requestCount(), 2);
  if (contents.debugger.isAttached()) contents.debugger.detach();
  checks.push('result mask cancel keeps revision, editing from another scene preserves both drafts and adds one cut to the original scene');
};
