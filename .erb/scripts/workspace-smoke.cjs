const assert = require('node:assert/strict');
const fs = require('node:fs');
const { BrowserWindow } = require('electron');

module.exports = async function exerciseWorkspace(contents) {
  const checks = [];
  const desktopSize = await contents.executeJavaScript(
    '[innerWidth, innerHeight]',
  );
  const evaluate = (code) => contents.executeJavaScript(code);
  const until = async (code) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (await evaluate(code)) return;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error(`Workspace assertion timed out: ${code}`);
  };
  const click = async (selector) => {
    if (
      await evaluate(
        `!!document.querySelector(${JSON.stringify(selector)})?.closest('[hidden]')`,
      )
    ) {
      await evaluate(
        "document.querySelector('[data-testid=toggle-queue]').click()",
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    await evaluate(
      `document.querySelector(${JSON.stringify(selector)}).click()`,
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
  };
  const fill = async (selector, value) => {
    await evaluate(`(() => {
      const control=document.querySelector(${JSON.stringify(selector)});
      const proto=control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(control, ${JSON.stringify(value)});
      control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input', { bubbles:true }));
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  };
  await until(`!!document.querySelector('[data-testid="preview-workspace"]')`);
  assert.equal(await evaluate("!!window.sessionService || !!window.taskQueueService || !!document.querySelector('[data-testid=open-legacy]')"), false);
  checks.push('preview starts without a V3 session, queue, or editor');
  assert.equal(
    await evaluate(
      "document.querySelector('[data-testid=toggle-queue]').getAttribute('aria-expanded')",
    ),
    'false',
  );
  await fill('[aria-label="모델 입력 형식"]', 'v5');
  await until(
    'document.querySelector(".pw-character-heading").innerText.includes("22")',
  );
  await fill('[aria-label="모델 입력 형식"]', 'v4.5');
  checks.push('model family switches without clearing the draft');
  await fill(
    '[data-testid="base-prompt"]',
    'two travelers, a quiet garden, afternoon light',
  );
  await fill('[aria-label="시드 방식"]', 'fixed');
  await fill('[aria-label="시드"]', '0');
  await click('[aria-label="배치 방식"] button:last-child');
  await click('[aria-label="위치 4행 2열"]');
  assert.equal(
    await evaluate(
      `document.querySelector('[aria-label="위치 4행 2열"]').getAttribute('aria-pressed')`,
    ),
    'true',
  );
  await click('[aria-label="캐릭터 추가"]');
  await fill('[aria-label="캐릭터 프롬프트"]', 'person, green coat');
  await click('[aria-label="캐릭터 앞으로"]');
  await click('[aria-label="캐릭터 삭제"]');
  assert.equal(
    await evaluate(
      `document.querySelectorAll('.pw-character-tabs button[aria-pressed]').length`,
    ),
    2,
  );
  checks.push('character add/reorder/delete and manual grid');
  await click('[data-testid="generate-preview"]');
  await until(
    `document.querySelector('.pw-history-strip button') && !document.querySelector('[role="alert"]')`,
  );
  await until(
    `document.querySelector('.pw-canvas > img').complete && document.querySelector('.pw-canvas > img').naturalWidth === 832`,
  );
  checks.push('visible SVG example and seed zero');
  await evaluate(`document.querySelector('.pw-review-options').open=true`);
  await fill('[aria-label="예제 응답"]', 'prompt-length');
  await click('[data-testid="generate-preview"]');
  await until(
    `document.querySelector('[role="alert"]')?.innerText.includes('입력 한도')`,
  );
  assert.equal(
    await evaluate(
      `document.querySelector('[data-testid="base-prompt"]').value`,
    ),
    'two travelers, a quiet garden, afternoon light',
  );
  checks.push('length error preserves input');
  await fill('[aria-label="예제 응답"]', 'connection');
  await click('[data-testid="generate-preview"]');
  await until(
    `document.querySelector('[role="alert"]')?.innerText.includes('입력은 그대로')`,
  );
  checks.push('connection error display');
  await fill('[aria-label="예제 응답"]', 'success');
  await fill('[data-testid="base-prompt"]', 'left | right');
  await click('[data-testid="generate-preview"]');
  await until(
    `document.querySelector('[role="alert"]')?.innerText.includes('| 문법')`,
  );
  await fill(
    '[data-testid="base-prompt"]',
    'two travelers, a quiet garden, afternoon light',
  );
  await click('[data-testid="generate-preview"]');
  await until(
    `document.querySelectorAll('.pw-history-strip button').length === 2 && !document.querySelector('[role="alert"]')`,
  );
  // Theme, scenes and queue remain synthetic; no account or disk backend is involved.
  const chooseTheme = async theme => {
    await click('[data-testid=open-api-settings]');
    await click('[data-testid=toggle-workspace-theme]');
    await click('[data-theme-option="' + theme + '"]');
    await until(`!!document.querySelector('[data-workspace-theme="${theme}"]')`);
    await click('[aria-label="환경설정 닫기"]');
  };
  await click('[data-testid=open-api-settings]');
  await click('[data-testid=settings-updates]');
  assert.ok(await evaluate("document.querySelector('[data-testid=check-update]').disabled && document.querySelector('[data-link=latest]').disabled"));
  await click('[data-testid=settings-feedback]');
  assert.ok(await evaluate("document.querySelector('[data-link=feedback]').disabled"));
  await click('[aria-label="환경설정 닫기"]');
  const initialTheme = await evaluate("document.querySelector('[data-workspace-theme]').dataset.workspaceTheme");
  const imageAppearance = () => evaluate(`(() => {
    const image = document.querySelector('.pw-canvas > img');
    return [image.currentSrc, getComputedStyle(image).filter, getComputedStyle(image).opacity];
  })()`);
  const originalAppearance = await imageAppearance();
  for (const theme of ['light', 'neutral', 'system', 'dark', 'blossom', 'sky', 'leaf']) {
    await chooseTheme(theme);
    assert.deepEqual(await imageAppearance(), originalAppearance);
    if (theme === 'neutral' && process.env.SDSTUDIO_SMOKE_NEUTRAL_SCREENSHOT) {
      const rect = await evaluate(`(() => {
        const {x, y, width, height} = document.querySelector('.pw-canvas').getBoundingClientRect();
        return {x: Math.ceil(x), y: Math.ceil(y), width: Math.floor(width), height: Math.floor(height)};
      })()`);
      fs.writeFileSync(process.env.SDSTUDIO_SMOKE_NEUTRAL_SCREENSHOT, (await contents.capturePage(rect)).toPNG());
    }
  }
  await chooseTheme(initialTheme);
  checks.push('all seven themes preserve the displayed result image');
  await click('[aria-label="캐릭터 삭제"]');
  await evaluate(
    "Array.from(document.querySelectorAll('.pw-prompts button')).find(b=>b.textContent==='캐릭터 삭제 취소').click()",
  );
  await until(
    "document.querySelectorAll('.pw-character-tabs button[aria-pressed]').length===2",
  );
  checks.push('character deletion can be undone');
  const sceneOnePrompt = await evaluate(
    "document.querySelector('[data-testid=base-prompt]').value",
  );
  await click('.pw-scenes button:nth-of-type(2)');
  await fill('[data-testid="base-prompt"]', 'scene two edited independently');
  await click('.pw-scenes button:nth-of-type(1)');
  assert.equal(
    await evaluate("document.querySelector('[data-testid=base-prompt]').value"),
    sceneOnePrompt,
  );
  await fill('[aria-label="시드 방식"]', 'random');
  await click('[data-testid="reserve-scenes"]');
  assert.equal(
    await evaluate("document.querySelectorAll('.pw-queue-jobs li').length"),
    6,
  );
  await click('[data-testid="start-queue"]');
  await until(
    "!!document.querySelector('.pw-queue-jobs [data-status=running]')",
  );
  await click('[data-testid="stop-queue"]');
  await until(
    "document.querySelectorAll('.pw-queue-jobs [data-status=done]').length===1 && !document.querySelector('.pw-queue-jobs [data-status=running]')",
  );
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.equal(
    await evaluate(
      "document.querySelectorAll('.pw-queue-jobs [data-status=pending]').length",
    ),
    5,
  );
  checks.push(
    'three scenes twice reserve six jobs and stop after the active example',
  );
  await click('[data-testid="start-queue"]');
  await until(
    "document.querySelectorAll('.pw-queue-jobs [data-status=done]').length===6",
  );
  const seeds = await evaluate(
    "Array.from(document.querySelectorAll('.pw-queue-jobs small')).map(x=>x.textContent)",
  );
  assert.equal(new Set(seeds).size, 6);
  await click('.pw-queue-jobs li:first-child button');
  await until(
    "document.querySelector('.pw-result-caption').innerText.includes('정원의 여행자')",
  );
  assert.ok(
    (
      await evaluate("document.querySelector('.pw-result-caption').innerText")
    ).includes(seeds[0]),
  );
  checks.push('resumed preview queue produces six distinct seeds and reopens an earlier result');
  await fill('[aria-label="모델 입력 형식"]', 'v5');
  for (let n = 0; n < 5; n++) {
    await click('[aria-label="캐릭터 추가"]');
    await fill('[aria-label="캐릭터 프롬프트"]', `extra character ${n}`);
  }
  await fill('[aria-label="모델 입력 형식"]', 'v4.5');
  await until(
    "document.querySelector('.pw-limit-warning')?.innerText.includes('활성 7명')",
  );
  assert.ok(
    await evaluate(
      "document.querySelector('[data-testid=generate-preview]').disabled",
    ),
  );
  await click('#pw-field-3');
  await evaluate(
    "document.querySelectorAll('.pw-character-tabs button[aria-pressed]')[0].click()",
  );
  await click('#pw-field-3');
  assert.equal(
    await evaluate(
      'document.querySelector(\'[aria-label="캐릭터 추가"]\')?.disabled',
    ),
    false,
  );
  for (let n = 0; n < 5; n++) {
    await evaluate(
      "Array.from(document.querySelectorAll('.pw-character-tabs button[aria-pressed]')).at(-1).click()",
    );
    await click('[aria-label="캐릭터 삭제"]');
  }
  await evaluate(
    "document.querySelectorAll('.pw-character-tabs button[aria-pressed]')[0].click()",
  );
  await click('#pw-field-3');
  checks.push(
    'model limit warns immediately and add follows active rather than stored count',
  );
  // A queue failure uses the same global alert area on the new screen.
  await fill('[aria-label="예제 응답"]', 'connection');
  await click('[data-testid="reserve-scenes"]');
  await click('[data-testid="start-queue"]');
  await until(
    "document.querySelector('.alert-window [role=alert]')?.innerText.includes('입력은 그대로')",
  );
  assert.equal(
    await evaluate(
      "document.querySelectorAll('.pw-queue-jobs [data-status=failed]').length",
    ),
    1,
  );
  await click('.alert-window button');
  await fill('[aria-label="예제 응답"]', 'success');
  await click('[data-testid="reserve-scenes"]');
  await click('[data-testid="start-queue"]');
  await until(
    "document.querySelectorAll('.pw-queue-jobs [data-status=done]').length===6",
  );
  checks.push('queue failure stops and displays a shared global alert');
  await evaluate(`document.querySelector('.pw-review-options').open=false`);
  // Compare actual canvas space at identical notebook viewport dimensions.
  await until(
    "document.querySelector('[data-testid=toggle-queue]').getAttribute('aria-expanded')==='false'",
  );
  const collapsedCanvas = await evaluate(
    "document.querySelector('.pw-canvas').getBoundingClientRect().height",
  );
  if (process.env.SDSTUDIO_SMOKE_COLLAPSED_SCREENSHOT)
    fs.writeFileSync(
      process.env.SDSTUDIO_SMOKE_COLLAPSED_SCREENSHOT,
      (await contents.capturePage()).toPNG(),
    );
  await click('[data-testid="toggle-queue"]');
  const expandedCanvas = await evaluate(
    "document.querySelector('.pw-canvas').getBoundingClientRect().height",
  );
  assert.ok(
    collapsedCanvas > expandedCanvas + 80,
    `${collapsedCanvas} vs ${expandedCanvas}`,
  );
  checks.push(
    'idle queue collapses automatically and manual collapse restores canvas height',
  );
  if (process.env.SDSTUDIO_SMOKE_SCREENSHOT)
    fs.writeFileSync(
      process.env.SDSTUDIO_SMOKE_SCREENSHOT,
      (await contents.capturePage()).toPNG(),
    );
  if (process.env.SDSTUDIO_SMOKE_LIGHT_SCREENSHOT) {
    await chooseTheme('light');
    await until(
      "document.querySelector('.preview-workspace').classList.contains('pw-light')",
    );
    fs.writeFileSync(
      process.env.SDSTUDIO_SMOKE_LIGHT_SCREENSHOT,
      (await contents.capturePage()).toPNG(),
    );
    await chooseTheme(initialTheme);
  }
  const window = BrowserWindow.fromWebContents(contents);
  window.setMinimumSize(360, 500);
  window.setContentSize(390, 844);
  await until('innerWidth === 390');
  assert.equal(
    await evaluate(
      `document.querySelector('.preview-workspace').scrollWidth <= document.querySelector('.preview-workspace').clientWidth + 1`,
    ),
    true,
  );
  await evaluate(
    `document.querySelector('[aria-label="시드"]').scrollIntoView({block:'center'})`,
  );
  assert.equal(
    await evaluate(
      `(() => { const r=document.querySelector('[aria-label="시드"]').getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight;})()`,
    ),
    true,
  );
  await fill('[aria-label="시드 방식"]', 'fixed');
  await fill('[aria-label="시드"]', '7');
  await click('[data-testid="generate-preview"]');
  await until(
    `document.querySelector('.pw-result-caption').innerText.includes('시드 7')`,
  );
  await evaluate(
    `document.querySelector('.pw-canvas-column').scrollIntoView({block:'start'})`,
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(
    await evaluate(
      `(() => {const r=document.querySelector('[data-testid="generate-preview"]').getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight;})()`,
    ),
    true,
  );
  checks.push('390px layout has no horizontal overflow and reachable controls');
  if (process.env.SDSTUDIO_SMOKE_NARROW_SCREENSHOT)
    fs.writeFileSync(
      process.env.SDSTUDIO_SMOKE_NARROW_SCREENSHOT,
      (await contents.capturePage()).toPNG(),
    );
  await evaluate(
    "document.querySelector('.pw-scene-queue').scrollIntoView({block:'start'})",
  );
  await click('[data-testid="reserve-scenes"]');
  await click('[data-testid="start-queue"]');
  await until(
    "!!document.querySelector('.pw-queue-jobs [data-status=running]')",
  );
  await click('[data-testid="stop-queue"]');
  await until(
    "document.querySelectorAll('.pw-queue-jobs [data-status=done]').length===1 && !document.querySelector('.pw-queue-jobs [data-status=running]')",
  );
  assert.ok(
    await evaluate(
      "document.querySelector('.preview-workspace').scrollWidth <= document.querySelector('.preview-workspace').clientWidth + 1",
    ),
  );
  assert.ok(
    await evaluate(
      "(() => {const r=document.querySelector('[data-testid=reserve-scenes]').getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight;})()",
    ),
  );
  checks.push(
    '390px scene queue can reserve, start and stop without horizontal overflow',
  );
  if (process.env.SDSTUDIO_SMOKE_QUEUE_SCREENSHOT)
    fs.writeFileSync(
      process.env.SDSTUDIO_SMOKE_QUEUE_SCREENSHOT,
      (await contents.capturePage()).toPNG(),
    );
  return {
    checks,
    desktop: desktopSize.join('x'),
    narrow: (await evaluate('[innerWidth,innerHeight]')).join('x'),
    simulatedErrors: true,
    canvasHeight: { collapsed: collapsedCanvas, expanded: expandedCanvas },
  };
};
