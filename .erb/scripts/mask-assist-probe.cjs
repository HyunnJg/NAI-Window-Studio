const assert = require('node:assert/strict');
const fs = require('node:fs');
const { app } = require('electron');
const {
  sleeve,
  measure,
} = require('../../src/__tests__/fixtures/maskSleeve.cjs');

module.exports = async ({
  contents,
  evaluate,
  click,
  until,
  checks,
  requests,
}) => {
  if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
  const action = (id) =>
    evaluate(`(() => {
    const button = document.querySelector('[data-testid="${id}"]:enabled');
    if (!button) throw Error('missing action: ${id}');
    button.click();
  })()`);
  const select = (id, value) =>
    evaluate(`(() => {
    const el = document.querySelector('#${id}');
    el.value = '${value}';
    el.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  const tool = (label) =>
    evaluate(`(() => {
    const button = [...document.querySelectorAll('.mask-tools button:enabled')]
      .find(b => b.textContent.trim()==='${label}');
    if (!button) throw Error('missing ${label}');
    button.click();
  })()`);
  await select('live-model', 'nai-diffusion-3');
  await select('live-size', 'large_portrait');
  async function openSource(joined) {
    await evaluate(`(async () => {
    const fixture = (${sleeve.toString()})(1024,1536,${joined});
    const c = document.createElement('canvas');
    c.width = fixture.width;
    c.height = fixture.height;
    c.getContext('2d').putImageData(new ImageData(fixture.rgba, c.width, c.height),0,0);
    const blob = await new Promise(resolve => c.toBlob(resolve,'image/png'));
    const d = new DataTransfer();
    d.items.add(new File([blob],'chart.png',{type:'image/png'}));
    const picker = document.querySelector('[data-testid=metadata-file]');
    picker.files = d.files;
    picker.dispatchEvent(new Event('change',{bubbles:true}));
    window.maskScore = (snapshot=false) => {
      const canvas = document.querySelector('.mask-stage canvas');
      const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      const binary = new Uint8Array(fixture.truth.length);
      for (let i=0;i<binary.length;i++) binary[i] = pixels[i*4+3] >= 128 ? 1 : 0;
      if (snapshot) { window.maskBaseline=binary; return; }
      for (let i=0;i<binary.length;i++) if(window.maskBaseline[i]) binary[i]=0;
      return (${measure.toString()})(fixture.truth,binary);
    };
  })()`);
    await until(() =>
      evaluate(
        "!!document.querySelector('[data-testid=image-use-inpaint]:enabled')",
      ),
    );
    await action('image-use-inpaint');
    await until(() =>
      evaluate(
        "document.querySelector('.mask-stage img')?.naturalWidth===1024 && !!document.querySelector('[data-testid=start-mask-assist]:enabled')",
      ),
    );
  }
  await openSource(false);
  const alpha = (x, y) =>
    evaluate(
      `document.querySelector('.mask-stage canvas').getContext('2d').getImageData(${2 * x},${2 * y},1,1).data[3]`,
    );
  const draw = async (x, y, endX = x, endY = y) => {
    const r = await evaluate(`(() => {
      const canvas = document.querySelector('.mask-stage canvas:last-child');
      canvas.scrollIntoView({block:'center',behavior:'instant'});
      const b=canvas.getBoundingClientRect();
      return {x:b.x,y:b.y,w:b.width,h:b.height};
    })()`);
    const pointer = (type, px, py) =>
      contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type,
        x: r.x + (px * r.w) / 512,
        y: r.y + (py * r.h) / 768,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
      });
    await pointer('mousePressed', x, y);
    await pointer('mouseMoved', endX, endY);
    await pointer('mouseReleased', endX, endY);
  };
  const active = () =>
    evaluate(
      "!!document.querySelector('[data-testid=apply-mask-assist]:enabled')",
    );
  const press = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
        type,
        key,
        code,
        windowsVirtualKeyCode,
        modifiers,
      });
    }
  };
  const returnedToStart = () =>
    evaluate("document.activeElement?.dataset.testid === 'start-mask-assist'");
  const memory = () =>
    app.getAppMetrics().find((p) => p.pid === contents.getOSProcessId()).memory
      .workingSetSize;
  async function sample(run) {
    await evaluate('window.maskScore(true)');
    const start = memory();
    let peak = start;
    const poll = setInterval(() => {
      peak = Math.max(peak, memory());
    }, 20);
    await evaluate(`(() => {
      const record = {start: performance.now(), maxGap:0};
      window.maskTiming=record;
      let last=record.start;
      function tick() {
        const now=performance.now();
        record.maxGap=Math.max(record.maxGap,now-last);
        last=now;
        if(!record.done) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    })()`);
    try {
      await run();
      peak = Math.max(peak, memory());
      const timing = await evaluate(`new Promise(resolve => {
        const record=window.maskTiming;
        const ms=Math.round(performance.now()-record.start);
        requestAnimationFrame(()=>{ record.done=true; resolve({ms, frameGapMs:Math.round(record.maxGap)}); });
      })`);
      return {
        ...timing,
        peakDeltaKiB: peak - start,
        coveragePct: await evaluate('window.maskScore()'),
      };
    } finally {
      clearInterval(poll);
    }
  }
  const manual = await sample(async () => {
    await evaluate(`(() => {
      const range = document.getElementById('mask-size');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(range,'60');
      range.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    for (const dx of [-28, 0, 28]) await draw(150 + dx, 207, 120 + dx, 455);
  });
  assert.ok(manual.coveragePct.sleeve > 80, JSON.stringify(manual));
  await tool('초기화');
  await draw(40, 125);
  assert.equal(await alpha(40, 125), 255);
  const mark = async () => {
    await draw(147, 230, 123, 430);
    await action('mask-exclude');
    await draw(116, 490, 116, 510);
  };
  const assisted = await sample(async () => {
    await action('start-mask-assist');
    await mark();
    await until(active);
    assert.equal(await alpha(136, 320), 0);
    assert.equal(await alpha(40, 125), 255);
    if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
      fs.writeFileSync(
        process.env.SDSTUDIO_GENERATION_SCREENSHOT,
        (await contents.capturePage()).toPNG(),
      );
    await action('apply-mask-assist');
  });
  assert.ok(assisted.coveragePct.sleeve > 94, JSON.stringify(assisted));
  assert.equal(assisted.coveragePct.hand, 0);
  assert.ok(assisted.coveragePct.background < 0.5);
  assert.equal(assisted.coveragePct.torso, 0);
  assert.equal(await alpha(40, 125), 255);
  // Undo immediately, with no intervening focus change or click.
  await press('z', 'KeyZ', 90, 2);
  assert.equal(await alpha(136, 320), 0, 'Ctrl+Z should undo the added mask');
  assert.ok(
    await evaluate(
      "document.activeElement.matches('.mask-tools button[aria-pressed=true]')",
    ),
  );
  assert.equal(await alpha(40, 125), 255);
  await action('start-mask-assist');
  await mark();
  await until(active);
  await action('apply-mask-assist');
  await tool('지우개');
  await draw(136, 320);
  assert.equal(await alpha(136, 320), 0);
  await tool('되돌리기');
  assert.equal(await alpha(136, 320), 255);
  await tool('되돌리기');
  assert.equal(await alpha(136, 320), 0);
  assert.equal(await alpha(40, 125), 255);
  await action('start-mask-assist');
  await mark();
  await until(active);
  await tool('획 되돌리기');
  assert.equal(await active(), false);
  await action('cancel-mask-assist');
  assert.equal(await alpha(136, 320), 0);
  assert.ok(await returnedToStart(), 'Cancel should return focus to selection');
  await action('start-mask-assist');
  await draw(147, 230);
  await press('Escape', 'Escape', 27);
  await until(returnedToStart);
  assert.equal(await alpha(40, 125), 255);
  await action('start-mask-assist');
  await evaluate(`(() => {
    window.realWorker = window.Worker;
    window.Worker = class {
      postMessage({marks}) {
        window.deliverLate = () => this.onmessage({data:new Uint8Array(marks.length).fill(1)});
      }
      terminate(){ window.maskTerminated=true; }
    };
  })()`);
  await mark();
  await until(() => evaluate("typeof window.deliverLate === 'function'"));
  await action('cancel-mask-assist');
  assert.ok(await evaluate('window.maskTerminated'));
  await evaluate('window.Worker=window.realWorker; true');
  await click('.workspace-mask-editor header button');
  await until(() =>
    evaluate("!document.querySelector('.workspace-mask-editor')"),
  );
  // A result for the previous image must not enable Add in the new editor.
  await openSource(true);
  await action('start-mask-assist');
  await evaluate('window.deliverLate()');
  assert.equal(await active(), false);
  assert.equal(await alpha(136, 320), 0);
  await evaluate('window.maskScore(true)');
  await mark();
  await until(active);
  await action('apply-mask-assist');
  const joined = await evaluate('window.maskScore()');
  assert.ok(joined.sleeve > 95, JSON.stringify(joined));
  await tool('되돌리기');
  await action('start-mask-assist');
  await mark();
  await until(active);
  await draw(233, 230, 209, 430);
  await until(active);
  await action('apply-mask-assist');
  const corrected = await evaluate('window.maskScore()');
  assert.ok(corrected.torso <= joined.torso);
  assert.ok(
    corrected.torso < 2 && corrected.sleeve > 95,
    JSON.stringify(corrected),
  );
  await click('.workspace-mask-editor header button');
  await until(() =>
    evaluate("!document.querySelector('.workspace-mask-editor')"),
  );
  assert.equal(requests(), 0);
  await click('[data-testid=project-list]');
  await click('[data-testid=project-new]');
  await until(() =>
    evaluate("document.querySelector('[data-testid=project-confirm]')?.open"),
  );
  await click('[data-testid=project-confirm-discard]');
  await until(() =>
    evaluate("!document.querySelector('[data-testid=project-confirm]')?.open"),
  );
  checks.push(
    'offline mask assist ' +
      JSON.stringify({ manual, assisted, joined, corrected }),
  );
};
