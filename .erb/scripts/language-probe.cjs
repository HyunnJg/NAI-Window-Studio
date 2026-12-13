const assert = require('node:assert/strict');
const fs = require('node:fs');

module.exports = function languageProbe({ contents, evaluate, click, until }) {
  const open = async () => {
    await click('[data-testid=open-api-settings]');
    await until(() => evaluate("!!document.querySelector('#workspace-language:enabled')"));
  };
  const close = async () => {
    const selector = '[data-testid=nai-auth-dialog] header button:enabled';
    await until(() => evaluate(`!!document.querySelector('${selector}')`));
    await click(selector);
  };
  const set = async language => {
    await evaluate(`(() => {
      const select = document.getElementById('workspace-language');
      select.value = '${language}';
      select.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await until(() => evaluate(`document.documentElement.lang === '${language}' &&
      !!document.querySelector('#workspace-language:enabled')`));
    assert.equal(await evaluate("document.querySelector('#settings-title').textContent"),
      { ko: '환경설정', en: 'Preferences', ja: '環境設定' }[language]);
    assert.equal(await evaluate("window.electron.ipcRenderer.invoke('get-config').then(c=>c.workspaceLanguage)"), language);
    assert.ok(await evaluate(`[document.querySelector('.studio-settings'), document.querySelector('.settings-body')]
      .every(el => el.scrollWidth <= el.clientWidth + 1)`), language + ' settings width');
  };
  const screenshot = async name => {
    if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
      contents.invalidate();
      await new Promise(resolve => setTimeout(resolve, 250));
      fs.writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.' + name + '.png',
        (await contents.capturePage()).toPNG());
    }
  };
  return {
    async change(language) {
      await open();
      await set(language);
      await close();
    },
    async narrow() {
      const win = require('electron').BrowserWindow.fromWebContents(contents);
      const [width, height] = win.getContentSize();
      const minimum = win.getMinimumSize();
      win.setMinimumSize(360, 500);
      win.setContentSize(1024, 740);
      await until(() => evaluate('innerWidth <= 1080'));
      await open();
      await evaluate(`(() => {
        const select = document.getElementById('workspace-language');
        select.value = 'en';
        select.dispatchEvent(new Event('change', {bubbles:true}));
      })()`);
      await until(() => evaluate("!!document.querySelector('.settings-language [role=alert]')"));
      assert.equal(await evaluate("document.documentElement.lang"), 'ko');
      assert.equal(await evaluate("document.querySelector('#workspace-language').value"), 'ko');
      await close();
      for (const language of ['en', 'ja']) {
        await open();
        await set(language);
        await until(() => evaluate("!!document.querySelector('[data-testid=settings-feedback]:enabled')"));
        await click('[data-testid=settings-feedback]');
        await screenshot(language + '-preferences');
        win.setContentSize(390, 844);
        await until(() => evaluate('innerWidth === 390'));
        assert.ok(await evaluate(`['.studio-settings', '.settings-body', '.studio-settings header', '.studio-settings nav']
          .every(s => { const el = document.querySelector(s); return el.scrollWidth <= el.clientWidth + 1; })`),
          language + ' narrow feedback');
        await screenshot(language + '-390');
        win.setContentSize(1024, 740);
        await until(() => evaluate('innerWidth === 1024'));
        await close();
        await screenshot(language + '-workspace');
        assert.ok(await evaluate(`[document.documentElement, document.querySelector('.pw-header')]
          .every(el => el.scrollWidth <= el.clientWidth + 1)`), language + ' narrow width');
      }
      win.setContentSize(width, height);
      win.setMinimumSize(...minimum);
    },
  };
};
