// Test only: exercise real renderer layout and bounded history reads without extra API requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { BrowserWindow, ipcMain } = require('electron');
const pause = () => new Promise((r) => setTimeout(r, 150));
exports.checkEditor = async ({
  contents,
  evaluate,
  click,
  fill,
  until,
  checks,
}) => {
  assert.equal(
    await evaluate("document.querySelector('.connected-extra-settings').open"),
    false,
  );
  const prompt = await evaluate("document.querySelector('#live-prompt').value");
  const negative = await evaluate(
    "document.querySelector('#live-negative').value",
  );
  await evaluate(
    "document.querySelector('button[aria-controls=live-negative]').click()",
  );
  assert.equal(
    await evaluate(
      "document.querySelector('#live-prompt').hidden && !document.querySelector('#live-negative').hidden",
    ),
    true,
  );
  await evaluate(
    "document.querySelector('.connected-prompt-tabs button').click()",
  );
  assert.deepEqual(
    await evaluate(
      "[document.querySelector('#live-prompt').value,document.querySelector('#live-negative').value]",
    ),
    [prompt, negative],
  );
  await click('.connected-extra-settings summary');
  assert.equal(
    await evaluate("document.querySelector('.connected-extra-settings').open"),
    true,
  );
  const before = await evaluate(
    "(()=>{const r=document.querySelector('[data-testid=prepare-generation]').getBoundingClientRect();return [r.left,r.top,r.bottom]})()",
  );
  await evaluate(
    "document.querySelector('[data-testid=input-scroll]').scrollTop=100000",
  );
  await pause();
  assert.deepEqual(
    await evaluate(
      "(()=>{const r=document.querySelector('[data-testid=prepare-generation]').getBoundingClientRect();return [r.left,r.top,r.bottom]})()",
    ),
    before,
  );
  assert.equal(
    await evaluate(
      "(()=>{const b=document.querySelector('[data-testid=prepare-generation]'),r=b.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b})()",
    ),
    true,
  );
  await evaluate(
    "document.querySelector('[data-testid=input-scroll]').scrollTop=0",
  );
  assert.ok(await evaluate("document.querySelector('#connected-sidebar').contains(document.querySelector('#live-queue-details'))"));
  assert.ok(await evaluate("document.querySelector('.connected-results .workspace-results-tray')?.open"));
  assert.equal(await evaluate("!!document.querySelector('#connected-sidebar .connected-history')"), false);
  checks.push(
    'prompt tabs retain text; daily AI controls remain visible and extra settings collapse; Generate remains reachable while editor scrolls',
  );
};
exports.checkGallery = async ({
  contents,
  evaluate,
  click,
  until,
  checks,
  profile,
  sourceProjectId,
}) => {
  // Exercise the result tray and the automation column together at desktop width.
  const window = BrowserWindow.fromWebContents(contents);
  // XFCE can maximize a window created at the work-area size. It then
  // restores the full width just after Electron reports a smaller viewport.
  if (window.isMaximized()) {
    window.unmaximize();
    await until(() => !window.isMaximized());
  }
  window.setContentSize(1400, 900);
  await until(() => evaluate('innerWidth===1400'));
  assert.notEqual(await evaluate("getComputedStyle(document.querySelector('#connected-sidebar')).display"), 'none');
  checks.push('desktop viewport shows the results tray beneath the canvas and the automation column');
  // Use a shared synthetic source for most thumbnails and distinct PNGs for both comparison pairs.
  const root = path.join(profile, 'projects-v1');
  const source = JSON.parse(
    fs.readFileSync(path.join(root, sourceProjectId, 'project.json')),
  );
  assert.ok(source.images.length);
  const fixtureId = randomUUID(),
    dir = path.join(root, fixtureId);
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'history'));
  const png = source.images[0];
  fs.copyFileSync(
    path.join(root, sourceProjectId, 'images', png.sha256 + '.png'),
    path.join(dir, 'images', png.sha256 + '.png'),
  );
  const fixture = {
    ...source,
    id: fixtureId,
    name: 'Synthetic layout gallery',
    images: Array.from({ length: 30 }, (_, i) => ({
      ...png,
      id: randomUUID(),
      seed: i,
    })),
  };
  const compare = require('./original-comparison-probe.cjs');
  await compare.addImages(evaluate,dir,fixture.images);
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(fixture));
  await evaluate(
    `(()=>{const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);window.__layoutURLs=new Set();window.__layoutURLRestore=()=>{URL.createObjectURL=create;URL.revokeObjectURL=revoke;};URL.createObjectURL=(blob)=>{const url=create(blob);window.__layoutURLs.add(url);return url;};URL.revokeObjectURL=(url)=>{window.__layoutURLs.delete(url);revoke(url);};})()`,
  );
  let reads = [];
  const allReads = [];
  const event = 'workspace-generation-image';
  const listener = (_event, id, imageId) => {
    allReads.push({ projectId: id, imageId });
    if (id === fixtureId) reads.push(imageId);
  };
  // handle invocations do not emit ipcMain events. Wrap the registered handler in this test process only.
  const original = ipcMain._invokeHandlers.get(event);
  assert.equal(typeof original, 'function');
  ipcMain.removeHandler(event);
  ipcMain.handle(event, (...args) => {
    listener(...args);
    return original(...args);
  });
  try {
    await click('[data-testid=project-list]');
    await until(() =>
      evaluate(
        `!!document.querySelector('[data-project-open="${fixtureId}"]')`,
      ),
    );
    await click(`[data-project-open="${fixtureId}"]`);
    await until(() =>
      evaluate("document.querySelectorAll('[data-image-id]').length===30"),
    );
    const scroller = '.workspace-result-scroll';
    const toolbarLayout = () => evaluate(`(() => {
      const bar = document.querySelector('.workspace-results-tray .gallery-primary-actions');
      const buttons = Array.from(bar.querySelectorAll('button'));
      const bounds = bar.getBoundingClientRect();
      const rects = buttons.map(button => button.getBoundingClientRect());
      return {
        viewport: innerWidth,
        width: bounds.width,
        buttonWidths: rects.map(rect => rect.width),
        labels: buttons.map(button => button.textContent.trim()),
        rows: new Set(rects.map(rect => Math.round(rect.top + rect.height / 2))).size,
        fits: rects.every(rect => rect.width > 0 && rect.left >= bounds.left && rect.right <= bounds.right + 1),
      };
    })()`);
    const wide = await toolbarLayout();
    const actionNames = labels => labels.map(label => label.replace(/ \(\d+\)$| \d+$/g, ''));
    assert.deepEqual(actionNames(wide.labels),
      ['이미지 선별기', '목록에서 선별', 'PNG 저장', 'ZIP 저장', '여러 컷 정리', '휴지통']);
    assert.equal(wide.rows, 1);
    assert.ok(wide.fits);
    const visibleThumbnailIds = () => evaluate(`(() => {
      const root = document.querySelector('${scroller}').getBoundingClientRect();
      return Array.from(document.querySelectorAll('${scroller} [data-image-id]'))
        .filter(card => {
          const r = card.getBoundingClientRect();
          return r.top <= root.bottom + 80 && r.bottom >= root.top - 80;
        }).map(card => card.dataset.imageId);
    })()`);
    const initialAllowed = new Set(await visibleThumbnailIds());
    initialAllowed.add(fixture.images.at(-1).id); // Full-size canvas.
    await evaluate("document.querySelector('.workspace-result-scroll .connected-history').scrollIntoView({block:'start'})");
    for (const id of await visibleThumbnailIds()) initialAllowed.add(id);
    await until(() =>
      evaluate(
        "document.querySelectorAll('.connected-thumbnail img').length>=2",
      ),
    );
    await pause();
    assert.ok(
      reads.length > 0 && reads.every(id => initialAllowed.has(id)),
      `Initial reads stay within the visible rows and the canvas (${reads.length})`,
    );
    assert.ok(
      !reads.includes(fixture.images[0].id),
      'offscreen oldest PNG is not fetched',
    );
    const firstReads = reads.length;
    assert.ok(await evaluate('window.__layoutURLs.size') <= initialAllowed.size);
    await evaluate(
      "document.querySelector('.workspace-result-scroll').scrollTop=100000",
    );
    await until(() => reads.includes(fixture.images[0].id));
    assert.ok(await evaluate(`(() => {
      const list = document.querySelector('.workspace-result-scroll');
      const button = list.querySelector('[data-testid=open-result-trash]');
      const r = button.getBoundingClientRect();
      return list.scrollTop > 0 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === button;
    })()`), 'trash stays reachable after scrolling through 30 results');
    await pause();
    const visibleAfterScroll = new Set([...initialAllowed, ...await visibleThumbnailIds()]);
    assert.ok(reads.every(id => visibleAfterScroll.has(id)), `Scrolled visible reads ${reads.length}`);
    await click(`[data-image-id="${fixture.images[0].id}"]`);
    await until(() =>
      evaluate(
        "document.querySelector('[data-testid=generated-seed]').textContent.includes('시드 0')",
      ),
    );
    assert.equal(
      await evaluate(
        "getComputedStyle(document.querySelector('.connected-thumbnail-preview img')).objectFit",
      ),
      'contain',
    );
    checks.push(
      `30-record gallery reads only visible thumbnails (${firstReads} initial IPC reads); scroll/select opens original-aspect PNG`,
    );
    await require('./workspace-selection-probe.cjs')({ contents, evaluate, click, until });
    window.setMinimumSize(360, 500);
    window.setContentSize(390, 844);
    await until(() => evaluate('innerWidth===390'));
    if (await evaluate("getComputedStyle(document.querySelector('.connected-results')).display === 'none'"))
      await click('.connected-mobile-switch');
    await until(() => evaluate("document.querySelector('.workspace-results-tray .gallery-primary-actions').offsetWidth > 0"));
    const narrow = await toolbarLayout();
    assert.deepEqual(actionNames(narrow.labels), actionNames(wide.labels));
    assert.ok(narrow.viewport === 390 && narrow.fits && narrow.rows > 1, `390px result buttons wrap within the tray: ${JSON.stringify(narrow)}`);
    checks.push('six result actions share one row at 1400px and wrap at 390px in the same order');
    await evaluate("document.querySelector('[data-testid=gallery-zip]').focus()");
    contents.sendInputEvent({type:'keyDown',keyCode:'Enter'});
    contents.sendInputEvent({type:'char',keyCode:'\r'});
    contents.sendInputEvent({type:'keyUp',keyCode:'Enter'});
    await until(() => evaluate("!!document.querySelector('[data-testid=result-zip][open]')"));
    assert.ok(await evaluate(`(() => {
      const d = document.querySelector('[data-testid=result-zip]');
      return d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth;
    })()`));
    contents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
    contents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await until(() => evaluate("!document.querySelector('[data-testid=result-zip]') && document.activeElement.dataset.testid === 'gallery-zip'"));
    await click('[data-testid=image-picker-open]');
    await until(() => evaluate("document.querySelector('.workspace-image-picker[open]')?.getBoundingClientRect().width === innerWidth"));
    const grid = '.workspace-image-picker[open] .image-picker-grid';
    const marks = () => evaluate(`Array.from(document.querySelectorAll('${grid} [aria-pressed=true]'), b => b.dataset.imageId)`);
    const beforeScroll = await marks();
    await evaluate(`document.querySelector('${grid}').scrollTop = 300`);
    await until(() => evaluate(`document.querySelector('${grid}').scrollTop > 0`));
    assert.ok(await evaluate(`Array.from(document.querySelectorAll('${grid} button')).every(card =>
      card.clientHeight >= 130 && card.scrollHeight <= card.clientHeight + 1)`), 'scroll instead of cropping cards');
    assert.deepEqual(await marks(), beforeScroll);
    // The two entry buttons share one grid. Temporary cleanup marks are never saved as picks.
    const currentScroll = () => evaluate(`document.querySelector('${grid}').scrollTop`);
    const top = await currentScroll();
    await click('[data-testid=picker-organize]');
    await until(() => evaluate("!!document.querySelector('[data-mode=batch]')"));
    assert.equal(await currentScroll(), top);
    await click('[data-testid=batch-unpicked]');
    assert.equal(await evaluate(`document.querySelectorAll('${grid} .picker-kept').length`), beforeScroll.length);
    const targets = await marks();
    assert.ok(targets.length && targets.every(id => !beforeScroll.includes(id)));
    const focusKept = () => evaluate(`(() => {
      const card = document.querySelector('${grid} .picker-kept').closest('button');
      card.focus({preventScroll:true});
      return card.dataset.imageId;
    })()`);
    const selectAll = async () => {
      await focusKept();
      contents.sendInputEvent({type:'keyDown', keyCode:'A', modifiers:['control']});
      contents.sendInputEvent({type:'keyUp', keyCode:'A', modifiers:['control']});
      await until(async () => (await marks()).length === fixture.images.length);
    };
    await selectAll();
    assert.ok(await evaluate(`Array.from(document.querySelectorAll('${grid} .picker-kept')).every(b => {
      const card = b.closest('button');
      const rect = card.getBoundingClientRect();
      const kept = b.getBoundingClientRect();
      const target = card.querySelector('.gallery-mark[data-picked=true]').getBoundingClientRect();
      return rect.left <= target.left && target.right < kept.left && kept.right <= rect.right;
    })`), 'cleanup and saved pick badges do not overlap');
    await click('[data-testid=undo-batch-all]');
    assert.deepEqual(await marks(), targets);
    await selectAll();
    const excluded = await focusKept();
    contents.sendInputEvent({type:'keyDown', keyCode:'Delete'});
    contents.sendInputEvent({type:'keyUp', keyCode:'Delete'});
    await until(async () => !(await marks()).includes(excluded));
    assert.equal((await marks()).length, fixture.images.length - 1);
    await click('[data-testid=batch-unpicked]');
    assert.deepEqual(await marks(), targets);
    await click('[data-testid=picker-zip]');
    await until(()=>evaluate("!!document.querySelector('[data-testid=result-zip][open]')"));
    assert.ok(await evaluate("document.querySelector('[data-testid=zip-picked]').checked"));
    await click('[data-testid=zip-close]');
    await until(()=>evaluate("document.activeElement.dataset.testid === 'picker-zip'"));
    assert.deepEqual(await marks(), targets);
    await click('.workspace-image-picker header button');
    await click('[data-testid=open-result-batch]');
    await until(() => evaluate("!!document.querySelector('[data-mode=batch]')"));
    assert.equal(await currentScroll(), top);
    assert.deepEqual(await marks(), []);
    await click('.workspace-image-picker nav button:first-child');
    assert.deepEqual(await marks(), beforeScroll);
    assert.equal(await currentScroll(), top);
    await click('.workspace-image-picker nav button:nth-child(2)');
    for (const image of fixture.images.slice(0, 2))
      await click(`.workspace-image-picker [data-image-id="${image.id}"]`);
    await until(() => evaluate("Array.from(document.querySelectorAll('.image-picker-pair img')).filter(img => img.naturalWidth > 0).length === 2"));
    assert.ok(await evaluate("Array.from(document.querySelectorAll('.image-picker-pair button'), b => b.getBoundingClientRect()).every(r => r.left >= 0 && r.right <= innerWidth)"));
    await compare.check({contents,evaluate,click,until,missing:path.join(dir,'images',fixture.images[1].sha256+'.png')});
    checks.push('full-resolution pairs support linked and independent drag, zoom, fit, missing originals and return focus');
    await click('[data-testid=picker-organize]');
    assert.equal(await currentScroll(), top);
    assert.ok(await evaluate("document.querySelector('.workspace-image-picker').scrollWidth <= innerWidth"));
    contents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
    contents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await until(() => evaluate("!document.querySelector('.workspace-image-picker[open]')"));
    assert.equal(await evaluate("document.activeElement.dataset.testid"), 'open-result-batch');
    checks.push('fullscreen grid and comparison fit desktop and 390px viewports; closing returns to the result list');
    await click(`[data-image-id="${fixture.images[0].id}"]`);
    assert.equal(
      await evaluate(
        "getComputedStyle(document.querySelector('.connected-results')).display!== 'none'",
      ),
      true,
    );
    assert.equal(
      await evaluate('document.documentElement.scrollWidth<=innerWidth'),
      true,
    );
    await evaluate(
      "document.querySelector('.connected-mobile-switch').click()",
    );
    assert.equal(
      await evaluate(
        "getComputedStyle(document.querySelector('.connected-input')).display!== 'none'",
      ),
      true,
    );
    assert.equal(
      await evaluate(
        "(()=>{const b=document.querySelector('[data-testid=prepare-generation]'),r=b.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b})()",
      ),
      true,
    );
    await evaluate(
      "document.querySelector('.connected-sidebar-toggle').click()",
    );
    assert.equal(
      await evaluate(
        "getComputedStyle(document.querySelector('#connected-sidebar')).display",
      ),
      'flex',
    );
    await evaluate(
      'document.querySelector(\'[aria-label="자동화 패널 닫기"]\').click()',
    );
    assert.equal(await evaluate(`document.querySelector('[data-image-id="${fixture.images[0].id}"]').getAttribute('aria-pressed')`), 'true');
    checks.push(
      '390px editor/canvas switch and sidebar drawer retain reachable fixed Generate with no horizontal overflow',
    );
    await click('[data-testid=project-list]');
    await until(() => evaluate("document.querySelector('.project-manager[open]')?.getBoundingClientRect().width === innerWidth"));
    assert.ok(await evaluate("document.querySelector('.project-manager').scrollWidth <= innerWidth && document.querySelector('[data-testid=project-backup-restore]').checkVisibility()"));
    await click('[data-testid=project-dialog-close]');
    window.setContentSize(1400, 900);
    await until(() => evaluate('innerWidth===1400'));
    assert.ok(await evaluate("document.querySelector('[data-testid=project-list]').getBoundingClientRect().bottom >= document.querySelector('[data-testid=open-api-settings]').getBoundingClientRect().top"));
    // Let resize/intersection-triggered reads settle before measuring the copy transition.
    let stable = 0;
    let readCount = allReads.length;
    await until(async () => {
      await pause();
      if (allReads.length === readCount) stable += 1;
      else stable = 0;
      readCount = allReads.length;
      return stable >= 2;
    });
    const beforeCopy = (
      await evaluate('window.electron.projects.list()')
    ).value.map((p) => p.id);
    const copyStart = allReads.length;
    await click('[data-testid=project-list]');
    await click('[data-testid=project-copy]');
    await click('[data-testid=project-copy-apply]');
    let copied;
    await until(async () => {
      copied = (await evaluate('window.electron.projects.list()')).value.find(
        (p) => !beforeCopy.includes(p.id),
      );
      return !!copied;
    });
    await until(
      () =>
        allReads.slice(copyStart).filter((r) => r.projectId === copied.id)
          .length >= 2,
    );
    await pause();
    assert.ok(
      allReads.slice(copyStart).every((r) => r.projectId === copied.id),
    );
    const copySnapshot = (
      await evaluate(`window.electron.projects.open('${copied.id}')`)
    ).value;
    assert.deepEqual(
      copySnapshot.project.images.map((i) => i.id),
      fixture.images.map((i) => i.id),
    );
    checks.push(
      'copy keeps image UUIDs but unkeyed gallery prop transition reads only the new project, not cached old project loaders',
    );
    await click('[data-testid=project-list]');
    await click('[data-testid=project-copy]');
    await click('[aria-label="현재 프로젝트 복제"] input[type=checkbox]');
    await click('[data-testid=project-copy-apply]');
    await until(() => evaluate("!document.querySelector('.project-manager[open]') && document.querySelector('.connected-history-heading span').textContent.trim()==='0'"));
    const inputs = (await evaluate('window.electron.projects.list()')).value.find(p => !beforeCopy.includes(p.id) && p.id !== copied.id);
    assert.deepEqual((await evaluate(`window.electron.projects.open('${inputs.id}')`)).value.project.scenes, fixture.scenes);
    checks.push('project manager opens at 390px; the desktop toolbar fits one line and an input-only copy retains scenes without results');
    await evaluate(
      "document.querySelector('.workspace-result-scroll').scrollTop=0",
    );
    await click('[data-testid=project-list]');
    await click('[data-testid=project-new]');
    await until(() => evaluate('window.__layoutURLs.size===0'));
    checks.push(
      'replacing project releases canvas/thumbnail object URLs and stale gallery work',
    );
  } finally {
    await evaluate('window.__layoutURLRestore?.()');
    ipcMain.removeHandler(event);
    ipcMain.handle(event, original);
  }
};
