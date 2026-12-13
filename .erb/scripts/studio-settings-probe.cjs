const assert = require('node:assert/strict');
const fs = require('node:fs');
const { app, session, shell, ipcMain } = require('electron');

module.exports = function stubUpdates() {
  let requests = 0;
  const links = [];
  const github = 'https://github.com/HyunnJg/NAI-Window-Studio';
  shell.openExternal = async url => { links.push(url); };
  if (process.env.SDSTUDIO_GENERATION_PHASE === 'theme') {
    const handle = ipcMain.handle.bind(ipcMain);
    let rejectStatus = true;
    let transfer = {phase:'idle'};
    let count = 0;
    let enabled = false;
    ipcMain.handle = (channel, listener) => channel !== 'studio-updates' ? handle(channel, listener) :
      handle(channel, async (event, action, value) => {
        if (action === 'status' && rejectStatus) {
          rejectStatus = false;
          throw Error('synthetic status failure');
        }
        if (action === 'open') return listener(event, action, value);
        if (action === 'transfer') {
          if (value === 'enable') enabled = true;
          if (value === 'download') transfer = ++count === 1
            ? { phase:'downloading', version:'99.0.1', received:45, size:100 }
            : { phase:'ready', version:'99.0.1' };
          if (value === 'cancel') transfer = {phase:'idle',problem:'cancelled'};
          return {...await listener(event,'status'), transfer, automaticDownload:enabled};
        }
        return {...await listener(event,action,value), transfer, automaticDownload:enabled};
      });
  }
  app.once('ready', () => {
    session.defaultSession.fetch = async (url, options) => {
      requests++;
      assert.equal(url, 'https://api.github.com/repos/HyunnJg/NAI-Window-Studio/releases/latest');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      if (requests === 1) throw Error('synthetic network failure');
      return Response.json({
        tag_name: 'v99.0.1', prerelease: false, draft: false,
        body: '작업실 변경 내역\n'.repeat(45) + '### 작업실에서 달라진 점\n\n**설정**에서 테마와 연결 정보를 관리할 수 있습니다.\n\n<img src="invalid">',
        html_url: 'https://invalid.invalid/',
      });
    };
  });
  return async function verify({ phase, evaluate, click, until, contents, checks }) {
    const screenshot = async name => {
      if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
        fs.writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.' + name + '.png',
          (await contents.capturePage()).toPNG());
      }
    };
    const press = id => click('[data-testid=' + id + ']');
    const wait = test => until(() => evaluate(test));
    await press('open-api-settings');
    await press('settings-updates');
    assert.equal(requests, 0);
    assert.equal(await evaluate('window.electron.updates.status().then(s=>s.current)'), require('../../package.json').version);
    if (phase === 'theme-reopen') {
      await wait("document.querySelector('[data-testid=auto-update-check]').checked");
      assert.ok(await evaluate("!!document.querySelector('.settings-notes')"));
      await press('auto-update-check');
      await wait("!document.querySelector('[data-testid=auto-update-check]').checked");
      checks.push('preferences and last notes survive a restart without a second request');
    } else {
      await wait("!!document.querySelector('[data-testid=check-update]:enabled')");
      assert.equal(await evaluate("document.querySelector('[data-testid=auto-update-check]').checked"), false);
      assert.ok(await evaluate("document.querySelector('.settings-body').innerText.includes('업데이트 정보를 읽지 못했습니다')"));
      assert.equal(await evaluate("document.querySelector('[data-testid=update-status]').textContent.trim()"), '');
      await press('check-update');
      await wait("document.querySelector('.settings-body').innerText.includes('연결하지 못했습니다')");
      await press('auto-update-check');
      await wait("document.querySelector('[data-testid=auto-update-check]').checked");
      await press('check-update');
      await wait("document.querySelector('[data-testid=update-status]').textContent.includes('99.0.1')");
      assert.equal(requests, 2);
      assert.equal(await evaluate("!!document.querySelector('.settings-notes img')"), false);
      assert.equal(await evaluate("!!document.querySelector('.pw-header .studio-update-dot')"), true);
      for (const [id, label] of [['open-api-settings','설정'], ['settings-updates','업데이트']]) {
        assert.equal(await evaluate(`document.querySelector('[data-testid=${id}]').getAttribute('aria-label')`), label + ' · 새 버전 있음');
      }
      assert.ok(await evaluate(`(() => {
        const panel = document.querySelector('.settings-body');
        const notes = panel.querySelector('.settings-notes p');
        const link = panel.querySelector('[data-link=latest]');
        return link.getBoundingClientRect().bottom <= panel.getBoundingClientRect().bottom &&
          notes.scrollHeight === notes.clientHeight && panel.scrollHeight > panel.clientHeight;
      })()`), 'long release notes have one scrollbar and leave both links visible');
      await screenshot('updates');
      await click('#auto-download');
      await wait("document.querySelector('#auto-download').checked");
      await press('download-update');
      await wait("document.querySelector('.settings-body progress')?.value===45");
      await press('cancel-update');
      await wait("document.querySelector('.settings-body').innerText.includes('다운로드를 취소했습니다')");
      await press('download-update');
      await wait("!!document.querySelector('[data-testid=install-update]:enabled')");
      checks.push('Windows transfer controls show progress, cancel, retry and await approval');
      await click('[data-link=latest]');
      await click('[data-link=history]');
      await press('settings-feedback');
      await evaluate("void Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__testInfo=text}}})");
      await press('copy-environment');
      const info = await evaluate('window.__testInfo');
      assert.equal(info, await evaluate("document.querySelector('[data-testid=environment-info]').textContent"));
      assert.match(info, /^NAI Window Studio [\d.]+\n(Windows|Linux) [\w.+-]+ (x64|arm64)$/);
      await evaluate('delete navigator.clipboard; delete window.__testInfo');
      await screenshot('feedback');
      await click('[data-link=feedback]');
      assert.deepEqual(links, ['/releases/latest','/releases','/issues/new'].map(s => github + s));
      checks.push('manual retry, plain notes, passive badge, fixed links and optional environment copy');
    }
    await press('toggle-workspace-theme');
    await screenshot('themes');
    await click('[aria-label="환경설정 닫기"]');
  };
};
