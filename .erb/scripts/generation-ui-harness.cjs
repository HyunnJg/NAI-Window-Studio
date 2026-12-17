// Test only: real app/preload/transport/worker, synthetic token and loopback ZIP response.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const http = require('node:http');
const { app, net, session, BrowserWindow, ipcMain } = require('electron');
const { png } = require('../../src/__tests__/fixtures/nai/png.cjs');
const JSZip = require('jszip');
const { pastelColors, checkResultToolbar } = require('./workspace-theme-probe.cjs');
const expectedPNG = png();
const initialQuitListeners = app.listenerCount('will-quit');
function queuePNG(number) {
  const pixels = Buffer.from([25 * number, 40, 220, 255, 0, 255, 25 * number, 255]);
  return require('electron').nativeImage.createFromBitmap(pixels, { width: 2, height: 1 }).toPNG();
}
const phase = process.env.SDSTUDIO_GENERATION_PHASE;
if (process.env.SDSTUDIO_SMOKE_APP_DATA)
  app.setPath('appData', process.env.SDSTUDIO_SMOKE_APP_DATA);
if (phase === 'recipe-reopen') {
  global.fetch = async (url, options) => {
    const { origin, pathname } = new URL(url);
    const first = origin === 'http://127.0.0.1:11434';
    assert.ok(first || origin === 'http://127.0.0.1:1234');
    assert.equal(options.headers.Authorization, first ? 'Bearer synthetic-dedicated-secret' : undefined);
    assert.equal(options.redirect, 'error');
    if (pathname === '/v1/models') {
      assert.equal(options.body, undefined);
      return Response.json({data:[{id:first ? 'mock-one:7b' : 'mock-two:7b'}]});
    }
    assert.equal(first, false);
    assert.equal(pathname, '/v1/chat/completions');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'mock-two:7b');
    assert.equal(JSON.parse(body.messages[1].content).instruction, '모의 초안');
    const content = JSON.stringify({repeats:1, cuts:[{ name:'모의 미소',setting:'park',emotion:'smile' }]});
    return Response.json({model:body.model, choices:[{finish_reason:'stop',message:{content}}]});
  };
}
if (phase === 'recipe') {
  let reviews = 0;
  global.fetch = async (url, options) => {
    assert.equal(new URL(url).origin, 'https://generativelanguage.googleapis.com');
    assert.equal(options.headers['x-goog-api-key'], 'synthetic-gemini-key');
    if (new URL(url).pathname === '/v1beta/models') {
      assert.equal(options.body, undefined);
      return Response.json({ models: [{ name: 'models/synthetic-vision', supportedGenerationMethods: ['generateContent'] }] });
    }
    const body = JSON.parse(options.body);
    if (body.contents[0].parts[1]?.inlineData) {
      assert.ok(++reviews <= 2);
      assert.ok(new URL(url).pathname.endsWith('/gemini-4-hydrogen:generateContent'));
      assert.equal(body.serviceTier, undefined);
      assert.equal(body.contents[0].parts.length, 2);
      assert.equal(body.contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
      const data = JSON.parse(body.contents[0].parts[0].text);
      assert.deepEqual(data, { baseline: 3, targets: reviews === 1 ? [4, 5, 6, 7, 8, 9] : [1, 2], instruction: '소매 색 확인',
        criteria: ['face', 'outfit'], language: 'ko' });
      assert.doesNotMatch(options.body, /private-path|인물의 얼굴과 복장 유지/);
      const findings = data.targets.reverse().map(number => ({
        number, verdict: number === 1 ? 'same' : [2, 4].includes(number) ? 'different' : 'uncertain',
        reason: number === 1 ? '소매 색이 기준과 같습니다.' : number === 2 ? '오른쪽 소매의 배색이 다릅니다.' : '검수 근거 ' + number,
      }));
      return Response.json({ candidates: [{ finishReason: 'STOP',
        content: { parts: [{ text: JSON.stringify({ findings }) }] } }] });
    }
    assert.equal(body.serviceTier, 'flex');
    assert.equal(body.generationConfig.topP, 0.9);
    assert.ok(new URL(url).pathname.endsWith('/gemini-3.8-flash:generateContent'));
    const input = JSON.parse(body.contents[0].parts[0].text);
    if (input.instruction === '모의 응답 유실') throw Error('simulated disconnect');
    if (['한 컷. 맑은 하늘.', '취소할 컷'].includes(input.instruction)) {
      assert.equal(input.sharedInstruction, input.instruction === '취소할 컷' ? '인물의 얼굴과 복장 유지' : undefined);
      options.signal.throwIfAborted();
      return new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    }
    if (input.target) {
      const { id } = input.target;
      const scene = id === 'scene-1';
      const draft = id === 'draft-2';
      const second = input.instruction === '두 항목 다시 수정';
      const both = input.instruction === '시선과 배경' || second;
      const expected = scene
        ? { id: 'scene-1', name: '', setting: 'sky', emotion: '', editable: 'setting' }
        : { id: draft ? 'draft-2' : 'recipe-3', name: draft ? 'smile' : '', setting: both ? 'courtyard' : '',
            editable: both ? 'both' : 'emotion',
            emotion: second ? 'looking away, blue coat' : draft ? 'smile' : 'relieved, soft smile' };
      assert.deepEqual(input, { instruction: input.instruction,
        sharedInstruction: draft ? '인물의 얼굴과 복장 유지' : '다음 요청에는 배경도 유지',
        style: '', characters: [], target: expected });
      const revised = { name: draft ? 'changed' : '', setting: scene ? 'evening sky' : both ? 'sunset' : 'unrequested',
        emotion: scene ? '' : second ? 'soft smile' : input.instruction === '경고' ? 'smile, smile, {blush' : 'looking away' };
      const edit = { targetId: input.instruction === '다른 컷' ? 'draft-1' : id, cuts: [revised], ...(draft && { repeats: 9 }) };
      return Response.json({ candidates: [{ finishReason: 'STOP', content: {
        parts: [{ text: JSON.stringify(edit) }],
      } }] });
    }
    const unspecified = input.instruction === '장수 미지정';
    if (!unspecified)
      assert.deepEqual(input, { instruction: '표정 세 컷, 각 두 장', sharedInstruction: '인물의 얼굴과 복장 유지', style: '', characters: [] });
    const cuts = ['tense', 'smile', 'relieved'].map((emotion) => ({
      name: emotion === 'relieved' ? 'smile' : emotion, setting: 'courtyard', emotion,
    }));
    return Response.json({ modelVersion: 'gemini-reported', usageMetadata: {
      promptTokenCount: 1000, candidatesTokenCount: 100, cachedContentTokenCount: 80 },
      candidates: [{ finishReason: 'STOP', content: {
      parts: [{ text: JSON.stringify({ cuts, repeats: unspecified ? 0 : 2 }) }],
    } }] });
  };
}
const profile = process.env.SDSTUDIO_USER_DATA_DIR;
const previewEffects = [];
if (phase === 'shot-preview') {
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => handle(channel, (...args) => {
    if (/^(nai-auth-|workspace-project-(create|save)|workspace-generation-(prepare|run))/.test(channel))
      previewEffects.push(channel);
    return listener(...args);
  });
}
let holdNetworkStatus;
if (phase === 'mcp') {
  const handle = ipcMain.handle.bind(ipcMain);
  let pending;
  holdNetworkStatus = () => {
    let release;
    pending = new Promise(resolve => { release = resolve; });
    return release;
  };
  ipcMain.handle = (channel, listener) => channel !== 'network-mode-status' ? handle(channel, listener)
    : handle(channel, async (...args) => { await pending; return listener(...args); });
}
const verifySettings = ['theme', 'theme-reopen'].includes(phase)
  ? require('./studio-settings-probe.cjs')() : null;
if (phase === 'theme') {
  const handle = ipcMain.handle.bind(ipcMain);
  let rejectOnce = true;
  let rejectLanguage = true;
  ipcMain.handle = (channel, listener) => channel !== 'workspace-preferences-save' ? handle(channel, listener) :
    handle(channel, (event, config) => {
      if (rejectLanguage && config.workspaceLanguage === 'en') {
        rejectLanguage = false;
        throw Error('synthetic language save failure');
      }
      if (rejectOnce && config.workspaceTheme === 'neutral') {
        rejectOnce = false;
        throw Error('synthetic config write failure');
      }
      return listener(event, config);
    });
}
if (phase === 'credentials') {
  let modelChecks = 0;
  global.fetch = async (url, options) => {
    assert.equal(new URL(url).origin, 'https://generativelanguage.googleapis.com');
    assert.equal(options.headers['x-goog-api-key'], 'synthetic-key');
    if (++modelChecks === 2) return new Response(null, {status: 429});
    return Response.json({candidates: [{finishReason: 'STOP', content: {parts: [
      {text: JSON.stringify({cuts: [{name:'테스트', setting:'sky', emotion:''}], repeats:0})},
    ]}}]});
  };
  app.once('ready', () => {
    let balanceChecks = 0;
    session.defaultSession.fetch = async (url, options) => {
      assert.equal(url, 'https://image.novelai.net/user/subscription');
      assert.equal(options.headers.Authorization, 'Bearer synthetic-token');
      if (++balanceChecks === 2) return new Response(null, {status:403});
      return Response.json({trainingStepsLeft: {fixedTrainingStepsLeft:12, purchasedTrainingSteps:0}});
    };
  });
}
const checks = [],
  remote = [],
  errors = [];
let firstRequestHash;
const sentSteps = [];
let requests = 0,
  lock,
  loopback,
  completed = false;
app.requestSingleInstanceLock = () => true;
let pauseStatus = false;
const delayedStatus = [];
const releaseStatus = () => {
  pauseStatus = false;
  delayedStatus.splice(0).forEach((resolve) => resolve());
};
let simulateBusy = false;
if (phase === 'inpaint') {
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => channel !== 'workspace-generation-status' ? handle(channel, listener)
    : handle(channel, async (...args) => {
      const reply = await listener(...args);
      return simulateBusy && reply.ok ? { ...reply, value: { ...reply.value, active: true } } : reply;
    });
}
if (phase === 'queue-errors') {
  const realTimeout = global.setTimeout;
  // Test only: shorten the product90s network deadline without changing production options.
  global.setTimeout = (callback, delay, ...args) =>
    realTimeout(
      callback,
      delay >= 85000 && delay <= 90000 ? 900 : delay,
      ...args,
    );
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) =>
    handle(channel, async (...args) => {
      const value = await listener(...args);
      if (
        pauseStatus &&
        [
          'workspace-generation-status',
          'workspace-generation-queue-status',
        ].includes(channel)
      )
        await new Promise((resolve) => delayedStatus.push(resolve));
      return value;
    });
}
const archive = new JSZip();
archive.file('image.png', expectedPNG);
const payload = archive.generateAsync({
  type: 'nodebuffer',
  compression: 'DEFLATE',
  streamFiles: true,
});
const server = http.createServer(async (request, response) => {
  requests++;
  const number = requests;
  assert.equal(
    request.headers.authorization,
    'Bearer synthetic-never-a-real-token',
  );
  let body = '';
  for await (const chunk of request) body += chunk;
  if (requests === 1)
    firstRequestHash = require('node:crypto')
      .createHash('sha256')
      .update(body)
      .digest('hex');
  const parsed = JSON.parse(body);
  if (phase === 'release-flow') {
    assert.equal(parsed.model, number === 1 ? 'nai-diffusion-5-full' : 'nai-diffusion-3-inpainting');
    if (number === 2) {
      assert.equal(parsed.action, 'infill');
      assert.ok(parsed.parameters.image && parsed.parameters.mask);
      assert.equal(parsed.input, 'embroidered sleeve');
    }
    const { width, height } = parsed.parameters;
    const zip = new JSZip();
    zip.file('image.png', require('electron').nativeImage.createFromBitmap(
      Buffer.alloc(width * height * 4, number === 1 ? 180 : 255), { width, height }).toPNG());
    response.writeHead(200, {'Content-Type':'application/zip'});
    response.end(await zip.generateAsync({type:'nodebuffer'}));
    return;
  }
  if (phase === 'sampling') {
    assert.equal(parsed.model, 'nai-diffusion-4-5-full');
    assert.deepEqual([parsed.parameters.sampler, parsed.parameters.noise_schedule, parsed.parameters.cfg_rescale],
      ['k_dpmpp_2m', 'exponential', 0.35]);
    response.writeHead(200, { 'Content-Type': 'application/zip' });
    response.end(await payload);
    return;
  }
  sentSteps.push(parsed.parameters.steps);
  if (phase === 'card-batch') {
    assert.ok(number <= 4);
    assert.equal(parsed.parameters.director_reference_images.length, 1);
    assert.match(parsed.parameters.v4_prompt.caption.char_captions[0].char_caption, /traveler, blue coat/);
    response.writeHead(200, { 'Content-Type': 'application/zip' });
    response.end(await payload);
    return;
  }
  if (phase === 'scope-start') {
    assert.equal(parsed.parameters.tag_hint_transparent_background, true);
    assert.equal(parsed.parameters.straight_alpha, true);
    assert.equal(parsed.input.match(/transparent background/g).length, 1);
    response.writeHead(200, { 'Content-Type':'application/zip' });
    response.end(await payload);
    return;
  }
  if (phase === 'inpaint') {
    assert.equal(parsed.model,'nai-diffusion-3-inpainting');
    assert.equal(parsed.action,'infill');
    assert.ok(parsed.parameters.mask && parsed.parameters.image);
    assert.equal(parsed.parameters.add_original_image, true);
    if (number === 2) {
      assert.equal(parsed.input, 'embroidered sleeve');
      assert.deepEqual([parsed.parameters.width, parsed.parameters.height], [128, 128]);
    }
    const zip = new JSZip();
    zip.file('image.png', require('electron').nativeImage.createFromBitmap(
      Buffer.alloc(128 * 128 * 4, number === 1 ? 128 : 255), {width:128, height:128},
    ).toPNG());
    response.writeHead(200,{'Content-Type':'application/zip'});
    response.end(await zip.generateAsync({type:'nodebuffer'}));
    return;
  }
  if (phase === 'recipe') {
    assert.equal(parsed.model,'nai-diffusion-furry-3');
    assert.equal(parsed.parameters.width,640);
    assert.equal(parsed.parameters.height,896);
    assert.equal(parsed.parameters.v4_prompt,undefined);
    assert.match(parsed.input,/^(red|blue) coat, (rain|snow)$/);
    const zip = new JSZip();
    // Two synthetic shirts in the same scene. Only the right sleeve changes.
    const pixels = Buffer.alloc(640 * 896 * 4, Buffer.from([227, 238, 244, 255]));
    for (let y = 160; y < 736; y++) {
      for (let x = 35; x < 605; x++) {
        const d = Math.abs(x - 320);
        if (y < 160 + d * 0.48 || (x - 320) ** 2 + (y - 160) ** 2 < 88 ** 2) continue;
        const sleeve = d > 143;
        if (sleeve && y > 535 - d / 3) continue;
        const color = sleeve && number === 2 && x > 320 ? 0xffac5a45 : sleeve || y < 370
          ? 0xff325e93 : y >= 540 && y < 564 ? 0xffe9bb6c : 0xff263954;
        pixels.writeUInt32LE(color, (y * 640 + x) * 4);
      }
    }
    zip.file('image.png', require('electron').nativeImage.createFromBitmap(pixels, { width: 640, height: 896 }).toPNG());
    response.writeHead(200,{'Content-Type':'application/zip'});
    response.end(await zip.generateAsync({ type: 'nodebuffer' }));
    return;
  }
  assert.equal(parsed.model, 'nai-diffusion-5-full');
  assert.equal(parsed.parameters.image_format, 'png');
  assert.equal(parsed.parameters.width, 832);
  assert.equal(parsed.parameters.height, 1216);
  assert.equal(parsed.parameters.n_samples, 1);
  if (phase === 'mcp') {
    assert.match(parsed.input, /^smile(?:,|$)/);
    response.writeHead(200, { 'Content-Type': 'application/zip' });
    response.end(await payload);
    return;
  }
  if (phase === 'wildcard') {
    assert.equal(parsed.input, ['red coat', 'blue coat'][number - 1]);
    assert.equal(parsed.parameters.seed, 7);
    const zip = new JSZip();
    zip.file('image.png', queuePNG(number));
    response.writeHead(200, { 'Content-Type': 'application/zip' });
    response.end(await zip.generateAsync({ type: 'nodebuffer' }));
    return;
  }
  if (phase === 'empty') {
    assert.equal(parsed.input, '');
    assert.deepEqual(parsed.parameters.v4_prompt.caption, { base_caption: '', char_captions: [] });
    assert.equal(parsed.parameters.negative_prompt, number === 2 ? 'synthetic blur' : '');
    assert.equal(parsed.action, number === 3 ? 'img2img' : 'generate');
    if (number === 3) {
      assert.equal(parsed.parameters.strength, 0.375);
      assert.equal(parsed.parameters.noise, 0.137);
      assert.ok(Buffer.from(parsed.parameters.image, 'base64').subarray(0, 8).equals(expectedPNG.subarray(0, 8)));
    }
    response.writeHead(200, { 'Content-Type': 'application/zip' });
    response.end(await payload);
    return;
  }
  if (phase === 'img2img') {
    assert.equal(parsed.action, 'img2img');
    assert.equal(parsed.parameters.strength, 0.4);
    assert.equal(parsed.parameters.noise, 0.1);
    assert.equal(parsed.parameters.extra_noise_seed, parsed.parameters.seed);
    if (number === 1) assert.equal(parsed.parameters.director_reference_images, undefined);
    else {
      assert.equal(parsed.parameters.director_reference_images.length, 1);
      assert.notEqual(parsed.parameters.director_reference_images[0],parsed.parameters.image);
    }
    const source = Buffer.from(parsed.parameters.image, 'base64');
    assert.equal(source.readUInt32BE(16), 832);
    assert.equal(source.readUInt32BE(20), 1216);
    response.writeHead(200, { 'Content-Type': 'application/zip' });
    response.end(await payload);
    return;
  }
  if (phase === 'reference') {
    assert.equal(parsed.parameters.director_reference_images.length, 1);
    assert.equal(parsed.parameters.director_reference_descriptions[0].caption.base_caption, 'style');
    assert.deepEqual(parsed.parameters.director_reference_strength_values, [2.5]);
    assert.deepEqual(parsed.parameters.director_reference_secondary_strength_values, [0]);
    if (number === 3) fs.writeFileSync(lock, 'synthetic interrupted reference save');
    response.writeHead(200, { 'Content-Type': 'binary/octet-stream' });
    response.end(await payload); return;
  }
  if (phase === 'characters') {
    assert.equal(parsed.input, '');
    assert.equal(parsed.parameters.v4_prompt.caption.base_caption, '');
    const expected =
      number === 1
        ? ['person, blue coat']
        : ['person, blue coat', 'person, red coat'];
    assert.deepEqual(
      parsed.parameters.v4_prompt.caption.char_captions.map(
        (c) => c.char_caption,
      ),
      expected,
    );
    assert.deepEqual(
      parsed.parameters.v4_negative_prompt.caption.char_captions.map(
        (c) => c.char_caption,
      ),
      number === 1 ? ['purple beret'] : ['purple beret', ''],
    );
    assert.ok(parsed.parameters.v4_negative_prompt.caption.base_caption.includes('scene haze'));
    assert.ok(!parsed.parameters.v4_negative_prompt.caption.base_caption.includes('purple beret'));
    assert.equal(parsed.parameters.v4_prompt.use_coords, false);
    assert.equal(parsed.parameters.v4_prompt.use_order, true);
    await new Promise((r) => setTimeout(r, 100));
    response.writeHead(200, { 'Content-Type': 'binary/octet-stream' });
    response.end(await payload);
    return;
  }
  if (phase === 'queue-errors') {
    if (number === 1) {
      response.writeHead(429);
      response.end('synthetic rate limit');
      return;
    }
    if (number === 3) {
      pauseStatus = true;
      return;
    } // Deliberately stall until the shortened test deadline.
    if (number === 4) {
      pauseStatus = true;
      fs.writeFileSync(lock, 'synthetic interrupted writer');
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (!response.destroyed) {
      response.writeHead(200, { 'Content-Type': 'binary/octet-stream' });
      response.end(await payload);
    }
    return;
  }
  if (number === (phase === 'queue' ? 13 : 3))
    fs.writeFileSync(lock, 'synthetic interrupted writer');
  await new Promise((r) =>
    setTimeout(r, number === (phase === 'queue' ? 7 : 2) ? 1200 : 150),
  );
  if (response.destroyed) return;
  response.writeHead(200, { 'Content-Type': 'binary/octet-stream' });
  if (phase === 'queue' && number <= 6) {
    const zip = new JSZip();
    zip.file('image.png', queuePNG(number));
    response.end(await zip.generateAsync({ type: 'nodebuffer' }));
  } else {
    response.end(await payload);
  }
});
const originalRequest = net.request.bind(net);
net.request = (options) => {
  assert.equal(options.url, 'https://image.novelai.net/ai/generate-image');
  assert.equal(options.session, session.defaultSession);
  assert.equal(options.method, 'POST');
  assert.ok(loopback);
  return originalRequest({ ...options, url: loopback });
};
app.once('ready', async () => {
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (details, callback) => {
      const allowed = new URL(details.url).hostname === '127.0.0.1';
      if (!allowed) remote.push('blocked-remote-request');
      callback({ cancel: !allowed });
    },
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  loopback = `http://127.0.0.1:${server.address().port}/fixture`;
});
function finish(code, error) {
  if (completed) return;
  completed = true;
  const report = {
    phase,
    ready: !error,
    checks,
    loopbackRequests: requests,
    actualAccountRequests: 0,
    externalRequests: remote,
    rendererErrors: errors,
    singleInstanceLockSimulated: true,
    nativeQuitObserved: !error,
    ...(error ? { error: String(error) } : {}),
  };
  fs.writeFileSync(
    process.env.SDSTUDIO_SMOKE_REPORT,
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
  app.exit(code);
}
setTimeout(() => finish(1, 'Generation smoke timeout'), 40000).unref();
process.on('uncaughtException', (error) => finish(1, error.stack));
process.on('unhandledRejection', (error) => finish(1, error.stack));
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', ({ level, message }) => {
    if (level === 'error') errors.push(message);
  });
  contents.on('render-process-gone', () =>
    finish(1, 'Unexpected renderer exit'),
  );
  contents.once('did-finish-load', async () => {
    // Keep theme/media changes and paint frames active in the isolated test window.
    if (phase.startsWith('theme') || phase === 'mask-assist') contents.setBackgroundThrottling(false);
    const evaluate = (code) => contents.executeJavaScript(code);
    const pause = () => new Promise((r) => setTimeout(r, 30));
    const until = async (test) => {
      for (let n = 0; n < 250; n++) {
        if (await test()) return;
        await pause();
      }
      throw Error('Generation UI wait: ' + String(test));
    };
    const click = async (selector) => {
      if (selector === '[data-testid=project-list]') {
        // The previous import may finish before the next status poll unlocks the toolbar.
        // Click once, in the same renderer task that observes the enabled button.
        await until(() => evaluate(`(() => {
          const button = document.querySelector('[data-testid=project-list]:enabled');
          if (!button) return false;
          button.click();
          return true;
        })()`));
        await until(() => evaluate("!!document.querySelector('[data-testid=project-dialog][open] [data-testid=project-dialog-close]:enabled')"));
        return;
      }
      const found = await evaluate(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el?.click(); return !!el; })()`,
      );
      assert.ok(found, `Missing click target: ${selector}`);
      await pause();
    };
    const languages = require('./language-probe.cjs')({contents, evaluate, click, until});
    const openThemes = async () => {
      await click('[data-testid=open-api-settings]');
      await until(() => evaluate("!!document.querySelector('[data-testid=toggle-workspace-theme]:enabled')"));
      await click('[data-testid=toggle-workspace-theme]');
      await until(() => evaluate("!!document.querySelector('[data-theme-option]:enabled')"));
    };
    const chooseTheme = async theme => {
      await openThemes();
      await click('[data-theme-option="' + theme + '"]');
      await until(() => evaluate(`!!document.querySelector('[data-workspace-theme="${theme}"]')`));
      await click('[aria-label="환경설정 닫기"]');
    };
    const fill = async (selector, value) => {
      assert.ok(await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), 'Missing input ' + selector);
      await evaluate(
        `(()=>{const c=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(c.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(c,${JSON.stringify(value)});c.dispatchEvent(new Event('input',{bubbles:true}));})()`,
      );
      await pause();
    };
    try {
      await until(() =>
        evaluate("!!document.querySelector('[data-testid=connected-workspace]')"),
      );
      await click('[data-testid=open-api-settings]');
      await until(() => evaluate("!!document.querySelector('[data-testid=nai-auth-dialog][open] header button:enabled')"));
      await click('[data-testid=nai-auth-dialog] header button');
      await until(() => evaluate("!document.querySelector('[data-testid=nai-auth-dialog]')"));
      checks.push('new workspace opens and closes API settings from its toolbar');
      // Reused profiles can restore the scenes left by the previous phase.
      if (!['reopen', 'offline', 'scope-open', 'recipe-reopen', 'sampling-reopen', 'release-reopen'].includes(phase))
        assert.deepEqual(await evaluate("[document.querySelector('#live-scene').length, document.querySelector('#live-prompt').value]"), [1, '']);
      if (['queue', 'queue-errors', 'mcp'].includes(phase)) {
        const seed = await evaluate(`window.electron.projects.create({
          name: 'Synthetic queue', selectedSceneId: 'scene-1',
          scenes: [1,2,3].map(n => ({
            id: 'scene-' + n, name: ${phase === 'mcp' ? "['기쁨','슬픔','당황'][n-1]" : "'Shot ' + n"},
            draft: {family:'v5',prompt:${phase === 'mcp' ? "['smile','sad','embarrassed'][n-1]" : "'synthetic subject ' + n"},negativePrompt:'',characters:[],
              placement:'auto',resolution:'portrait',seedMode:'random',seed:'0',steps:'23',guidance:'7',
              qualityTags:'standard',ucPreset:'heavy'}
          }))
        })`);
        assert.ok(seed.ok);
        const selector = '[data-project-open="' + seed.value.project.id + '"]';
        await click('[data-testid=project-list]');
        await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`));
        await click(selector);
        await until(() => evaluate("document.querySelector('#live-scene').length === 3"));
      }
      await until(() =>
        evaluate(
          "!!document.querySelector('[data-testid=connected-workspace]')",
        ),
      );
      if (phase === 'create')
        assert.equal(app.listenerCount('will-quit') - initialQuitListeners, 1,
          'one workspace shutdown listener regardless of provider count');
      await require('./workspace-layout-probe.cjs').checkEditor({ contents, evaluate, click, fill, until, checks });
      await evaluate("(()=>{window.__flowMessages=[];const node=document.querySelector('[data-testid=generation-status]');new MutationObserver(()=>{if(node.textContent.trim())window.__flowMessages.push(node.textContent.trim())}).observe(node,{childList:true,characterData:true,subtree:true})})()");
      if (process.env.SDSTUDIO_RUNTIME_REPORT && phase === 'create')
        await require('./runtime-ui-probe.cjs')(contents);
      if (phase === 'sampling' || phase === 'sampling-reopen') {
        const select = async (id, value) => {
          await evaluate(`(()=>{const el=document.getElementById('${id}');el.value='${value}';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        };
        const values = () => evaluate("['live-sampler','live-noise-schedule','live-cfg-rescale'].map(id=>document.getElementById(id).value)");
        if (phase === 'sampling') {
          assert.ok((await evaluate("window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)")).ok);
          await click('[data-testid=sampling-settings] summary');
          await select('live-model', 'nai-diffusion-4-5-full');
          await select('live-sampler', 'k_dpmpp_2m');
          await select('live-noise-schedule', 'exponential');
          await fill('#live-cfg-rescale', '0.35');
          await select('live-model', 'nai-diffusion-5-full-medium');
          assert.deepEqual(await values(), ['k_euler_ancestral','karras','0']);
          assert.match(await evaluate("document.querySelector('[data-testid=sampling-override]').textContent"), /Euler Ancestral · Karras · CFG Rescale 0.*DPM\+\+ 2M · Exponential · CFG Rescale 0.35/);
          assert.ok(await evaluate("['live-sampler','live-noise-schedule','live-cfg-rescale'].every(id=>document.getElementById(id).disabled)"));
          await select('live-model', 'nai-diffusion-4-5-full');
          assert.deepEqual(await values(), ['k_dpmpp_2m','exponential','0.35']);
          assert.equal(await evaluate("!!document.querySelector('[data-testid=transparent-background]')"), false);
          assert.equal(await evaluate("document.querySelector('[data-testid=sampling-override]') === null"), true);
          await click('[data-testid=prepare-generation]');
          await until(() => evaluate("document.querySelector('[data-testid=generated-png]')?.naturalWidth===2"));
          await until(() => evaluate("document.querySelector('[data-testid=select-all-queue-scenes]').matches(':enabled')"));
          await click('[data-testid=select-all-queue-scenes]');
          await fill('#live-interval','0');
          await fill('#live-repeats','2');
          await click('[data-testid=prepare-live-queue]');
          await until(() => evaluate("document.querySelector('[data-testid=queue-confirm]')?.textContent.includes('DPM++ 2M · Exponential · CFG Rescale 0.35')"));
          assert.equal(requests,1);
          await click('[data-testid=send-live-queue]');
          await until(async () => (await evaluate('window.electron.generation.queueStatus()')).value.queue?.items.every(i=>i.status==='done'));
          assert.equal(requests,3);
          checks.push('single and two queued loopback requests match the selected sampler, schedule and rescale');
        } else {
          await click('[data-testid=project-list]');
          await until(() => evaluate("!!document.querySelector('[data-project-open]')"));
          await click('[data-project-open]');
          await until(() => evaluate("document.querySelector('#live-model').value==='nai-diffusion-4-5-full'"));
          assert.deepEqual(await values(), ['k_dpmpp_2m','exponential','0.35']);
          assert.equal(requests,0);
          checks.push('a new process reopens the same advanced sampling settings');
        }
      } else if (phase === 'mask-assist') {
        await require('./mask-assist-probe.cjs')({contents, evaluate, click, until, checks, requests: () => requests});
      } else if (phase === 'shot-preview') {
        await require('./shot-preview-probe.cjs')({contents,evaluate,click,fill,until,checks,expectedPNG,sideEffects:previewEffects,requests:()=>requests});
      } else if (phase === 'card-batch') {
        await require('./card-cut-batch-probe.cjs')({contents, evaluate, click, fill, until, checks, requests: () => requests, expectedPNG});
      } else if (phase === 'scope-start' || phase === 'scope-open') {
        await require('./shoot-scope-probe.cjs')({phase,evaluate,click,fill,until,checks,requests:()=>requests});
      } else if (phase === 'release-flow' || phase === 'release-reopen') {
        await require('./release-flow-probe.cjs')({phase, profile, contents, evaluate, click, fill, until, requestCount: () => requests});
        checks.push(phase === 'release-flow' ? 'restored project: review six in English, Japanese and Korean with identical queue and picks, stop after one, select with arrow, inpaint and export WebP' : 'restarted with original results, selected cut and edit intact');
      } else if (phase === 'mcp') {
        await require('./studio-mcp-probe.cjs')({evaluate, click, until, checks, holdNetworkStatus});
      } else if (phase === 'wildcard') {
        // Keep caret and blur checks independent of the desktop's foreground window.
        contents.debugger.attach('1.3');
        await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
        assert.ok((await evaluate("window.electron.naiAuth.setToken('synthetic-never-a-real-token', false)")).ok);
        await evaluate(`(() => {
          for (const [id, value] of [['live-quality', 'none'], ['live-seed-mode', 'fixed']]) {
            const control = document.getElementById(id);
            control.value = value;
            control.dispatchEvent(new Event('change', { bubbles: true }));
          }
        })()`);
        await fill('#live-seed', '7');
        const weighted = '1.3::red coat, gold trim::, smile';
        await fill('#live-prompt', weighted);
        assert.equal(await evaluate("document.querySelector('.connected-scene-prompts').innerText.includes('가중치 범위 확인')"), false);
        const moveCaret = async (start, end = start) => {
          await evaluate(`(() => {
            const input = document.querySelector('#live-prompt');
            input.focus();
            input.setSelectionRange(${start}, ${end});
          })()`);
        };
        const readWeight = () => evaluate("document.querySelector('.prompt-caret-weight')?.textContent");
        await moveCaret(weighted.indexOf('red'));
        await until(async () => (await readWeight()) === '현재 가중치 ×1.3');
        assert.equal(await evaluate("document.querySelector('#live-prompt').getAttribute('aria-describedby')"), 'live-prompt-weight');
        await moveCaret(weighted.indexOf('smile'));
        await until(async () => !(await readWeight()));
        await moveCaret(weighted.lastIndexOf('::'));
        await until(async () => (await readWeight()) === '현재 가중치 ×1.3');
        await moveCaret(5, weighted.length);
        await until(async () => !(await readWeight()));
        for (const theme of ['light', 'dark']) {
          await chooseTheme(theme);
          const range = await evaluate(`(() => {
            const input = document.querySelector('#live-prompt');
            const layer = input.nextElementSibling;
            const mark = layer.querySelector('[data-weight]');
            return [layer.textContent, mark.textContent, getComputedStyle(mark).backgroundColor,
              getComputedStyle(layer).pointerEvents, layer.getAttribute('aria-hidden')];
          })()`);
          assert.equal(range[0], weighted);
          assert.equal(range[1], 'red coat, gold trim');
          assert.notEqual(range[2], 'rgba(0, 0, 0, 0)');
          assert.deepEqual(range.slice(3), ['none', 'true']);
        }
        await fill('#live-prompt', ('한글 {{nested}}, ' + weighted + '\n').repeat(22));
        await evaluate(`(() => {
          const input = document.querySelector('#live-prompt');
          input.focus();
          input.setSelectionRange(3, 11);
          input.scrollTop = input.scrollHeight;
        })()`);
        await until(() => evaluate(`(() => {
          const input = document.querySelector('#live-prompt'), layer = input.nextElementSibling;
          return input.scrollTop > 0 && layer.scrollTop === input.scrollTop &&
            layer.clientWidth === input.clientWidth && Math.abs(layer.scrollHeight - input.scrollHeight) <= 1 &&
            input.selectionStart === 3 && input.selectionEnd === 11;
        })()`));
        await click('.connected-prompt-tabs button:last-child');
        await evaluate("document.querySelector('#live-negative').focus()");
        await fill('#live-negative', '{hat');
        await evaluate("document.querySelector('#live-negative').setSelectionRange(2, 2)");
        assert.equal(await evaluate("document.querySelector('#live-negative + div .prompt-unmatched').textContent"), '{');
        assert.equal(await evaluate("!!document.querySelector('#live-negative-weight-notes')"), false);
        await until(() => evaluate("document.querySelector('#live-negative-weight-notes')?.innerText.includes('입력 끝')"));
        assert.equal(await evaluate("document.querySelector('#live-negative').getAttribute('aria-describedby')"), 'live-negative-weight live-negative-weight-notes');
        await fill('#live-negative', '{hats');
        await evaluate("document.querySelector('#live-negative').blur()");
        await until(() => evaluate("document.querySelector('#live-negative').getAttribute('aria-describedby') === 'live-negative-weight-notes'"));
        await evaluate("document.querySelector('#live-negative').focus()");
        await fill('#live-negative', '1..5::hat');
        assert.match(await evaluate("document.querySelector('#live-negative-weight-notes').innerText"), /소수점/);
        await click('.connected-prompt-tabs button:first-child');
        assert.equal(await evaluate("document.querySelectorAll('.prompt-weight-notes').length"), 0);
        await click('.connected-prompt-tabs button:last-child');
        assert.match(await evaluate("document.querySelector('#live-negative-weight-notes').innerText"), /소수점/);
        await fill('#live-negative', '1.5::hat::');
        await evaluate("document.querySelector('#live-negative').blur()");
        await until(() => evaluate("!document.querySelector('#live-negative').hasAttribute('aria-describedby')"));
        assert.equal(await evaluate("document.querySelectorAll('.prompt-weight-notes').length"), 0);
        await fill('#live-negative', '');
        await click('.connected-prompt-tabs button:first-child');
        await fill('#live-prompt', '1.3::bl::, smile');
        await evaluate(`(() => {
          const input = document.querySelector('#live-prompt');
          input.focus();
          input.setSelectionRange(7, 7);
          document.execCommand('insertText', false, 'u');
        })()`);
        const option = '#live-prompt-tags [role=option]';
        await until(() => evaluate("!!document.querySelector('#live-prompt-tags [role=option]')"));
        const word = await evaluate("document.querySelector('#live-prompt-tags [role=option]').textContent");
        await click(option);
        assert.equal(await evaluate("document.querySelector('#live-prompt').value"), '1.3::' + word + '::, smile');
        await evaluate("document.querySelector('#live-prompt').focus(); document.execCommand('undo')");
        assert.equal(await evaluate("document.querySelector('#live-prompt').value"), '1.3::blu::, smile');
        await evaluate(`(() => {
          const input = document.querySelector('#live-prompt');
          input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
          input.setSelectionRange(5, 8);
          document.execCommand('insertText', false, '웃음');
        })()`);
        assert.equal(await evaluate("document.querySelector('#live-prompt + div [data-weight]').textContent"), '웃음');
        assert.equal(await evaluate("document.querySelector('#live-prompt').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}))"), true);
        await evaluate("document.querySelector('#live-prompt').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'웃음'}))");
        // A completed tag keeps Enter's native newline, and Shift+Enter also works on partial tags.
        for (const [typed, shiftKey] of [['1girl', false], ['blu', true]]) {
          await fill('#live-prompt', typed);
          await until(() => evaluate("!!document.querySelector('#live-prompt-tags [role=option]')"));
          if (!shiftKey) assert.equal(await evaluate("document.querySelector('#live-prompt-tags [role=option]').textContent"), typed);
          assert.equal(await evaluate(`document.querySelector('#live-prompt').dispatchEvent(new KeyboardEvent('keydown', {
            key:'Enter', shiftKey:${shiftKey}, bubbles:true, cancelable:true
          }))`), true);
          assert.equal(await evaluate("document.querySelector('#live-prompt').value"), typed);
        }
        contents.debugger.detach();
        await fill('#live-prompt', '{red coat|blue coat}');
        await fill('#live-interval', '0');
        await click('[data-testid=preview-wildcard]');
        await click('[data-shot-index="1"]');
        assert.match(await evaluate("document.querySelector('[data-testid=shot-input]').textContent"),/blue coat/);
        assert.equal(requests, 0);
        await click('[data-testid=shot-review]');
        await until(() => evaluate("!!document.querySelector('[data-testid=send-live-queue]:enabled')"));
        const labels = await evaluate("Array.from(document.querySelectorAll('[data-testid=queue-confirm] li'), row => row.textContent)");
        assert.equal(labels.length, 2);
        assert.match(labels[0], /후보 1 · red coat · 시드 7/);
        assert.match(labels[1], /후보 2 · blue coat · 시드 7/);
        assert.equal(requests, 0);
        await click('[data-testid=send-live-queue]');
        const readProject = () => evaluate(`(async () => {
          const row = (await window.electron.projects.list()).value[0];
          return row && (await window.electron.projects.open(row.id)).value?.project;
        })()`);
        await until(async () => (await readProject())?.images.length === 2);
        const saved = await readProject();
        assert.equal(saved.scenes[0].draft.prompt, '{red coat|blue coat}');
        assert.deepEqual(saved.images.map(image => [image.draft.prompt, image.seed]), [['red coat', 7], ['blue coat', 7]]);
        assert.notEqual(saved.images[0].sha256, saved.images[1].sha256);
        const edit = '[data-testid=result-director-tools]';
        await until(() => evaluate("document.querySelector('[data-testid=result-director-tools]')?.disabled === false"));
        await click(edit);
        await until(() => evaluate("!!document.querySelector('[data-testid=director-transform]:enabled')"));
        await click('[data-testid=director-transform]');
        await until(() => evaluate("document.querySelector('[data-testid=director-status]')?.textContent.includes('저장했습니다')"));
        const edited = (await readProject()).images.find(image => image.origin === 'edited');
        assert.equal(edited.tool, 'pixel-snap');
        assert.ok(saved.images.some(image => image.id === edited.sourceId && image.sceneId === edited.sceneId));
        assert.equal(requests, 2);
        await click('[data-testid=director-tools] header button');
        checks.push('wildcard queue saved both originals and the local Pixel Snap edit in the source scene');
        await require('./wildcard-insertion-probe.cjs')({ contents, evaluate, click, fill, until });
        assert.equal(requests, 2);
        checks.push('only the chosen second character UC receives the wildcard and both candidates can be reviewed without sending');
      } else if (phase === 'empty') {
        assert.ok((await evaluate("window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)")).ok);
        await evaluate(`(() => {
          for (const id of ['live-quality', 'live-uc-preset']) {
            const select = document.getElementById(id);
            select.value = 'none';
            select.dispatchEvent(new Event('change', { bubbles:true }));
          }
        })()`);
        async function saved(count) {
          await until(async () => {
            if (requests !== count) return false;
            return evaluate(`(async () => {
              const project = (await window.electron.projects.list()).value[0];
              return project && (await window.electron.projects.open(project.id)).value?.project.images.length === ${count}
                && document.querySelector('[data-testid=prepare-generation]').matches(':enabled');
            })()`);
          });
        }
        await click('[data-testid=prepare-generation]');
        await saved(1);
        checks.push('single generation saves an image with both text fields empty');
        await click('.connected-prompt-tabs button:last-child');
        await fill('#live-negative', 'synthetic blur');
        await fill('#live-interval', '0');
        await fill('#live-repeats', '1');
        if (!(await evaluate("document.querySelector('[data-queue-scene]').checked")))
          await click('[data-queue-scene]');
        await click('[data-testid=prepare-live-queue]');
        await until(() => evaluate("!!document.querySelector('[data-testid=send-live-queue]:enabled')"));
        assert.equal(requests, 1);
        await click('[data-testid=send-live-queue]');
        await saved(2);
        checks.push('negative-only queue review sends nothing until confirmed, then saves the result');
        await fill('#live-negative', '');
        await evaluate(`(() => {
          const files = new DataTransfer();
          files.items.add(new File([new Uint8Array(${JSON.stringify([...expectedPNG])})], 'synthetic.png', {type:'image/png'}));
          const picker = document.querySelector('[data-testid=metadata-file]');
          picker.files = files.files;
          picker.dispatchEvent(new Event('change', { bubbles:true }));
        })()`);
        await click('[data-testid=image-use-variation]');
        await until(() => evaluate("document.querySelector('[data-testid=reference-panel] img')?.naturalWidth === 832"));
        await fill('[aria-label="변형 강도 수치"]', '0.375');
        await fill('[aria-label="노이즈 수치"]', '0.137');
        await click('[data-testid=prepare-generation]');
        await saved(3);
        checks.push('image-only generation sends the chosen strength and noise with its PNG');
      } else if (phase === 'inpaint') {
        await require('./inpaint-ui-probe.cjs')({contents,evaluate,click,fill,until,checks,requestCount:()=>requests,
          setBusy: value => { simulateBusy = value; }});
      } else if (phase === 'theme' || phase === 'theme-reopen') {
        const light = () => evaluate("document.querySelector('.connected-workspace').classList.contains('pw-light')");
        if (phase === 'theme-reopen') {
          assert.equal(await evaluate('document.documentElement.lang'), 'ja');
          assert.equal(await evaluate("document.querySelector('[data-testid=open-api-settings]').textContent"), '設定');
          await languages.change('ko');
          checks.push('Japanese survives restart and switches back without resetting theme');
        }
        await verifySettings({ phase, evaluate, click, until, contents, checks });
        const saved = await evaluate("window.electron.preferences.read()");
        if (phase === 'theme') {
          assert.equal(saved.whiteMode, true);
          assert.equal(await light(), true);
          await chooseTheme('system');
          const { nativeTheme } = require('electron');
          for (const mode of ['dark', 'light']) {
            nativeTheme.themeSource = mode;
            await until(async () => (await light()) === (mode === 'light'));
          }
          await openThemes();
          await click('[data-theme-option=neutral]');
          await until(() => evaluate("!!document.querySelector('.workspace-theme-picker [role=alert]')"));
          assert.equal(await evaluate("document.querySelector('[data-workspace-theme]').dataset.workspaceTheme"), 'system');
          await click('[data-theme-option=neutral]');
          await until(() => evaluate("!!document.querySelector('[data-workspace-theme=neutral]')"));
          await click('[aria-label="환경설정 닫기"]');
          checks.push('legacy light preference loads and system theme follows live OS changes');
          await languages.narrow();
          checks.push('English and Japanese preferences and header fit a narrow window');
        } else {
          assert.equal(saved.workspaceTheme, 'neutral');
          await until(() => evaluate("!!document.querySelector('[data-workspace-theme=neutral]')"));
          const background = selector => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor`);
          assert.equal(await background('.connected-canvas'), 'rgb(128, 128, 128)');
          assert.equal(await background('.connected-empty'), 'rgb(48, 48, 48)');
          await click('[data-testid=open-api-settings]');
          assert.equal(await background('[data-testid=nai-auth-dialog][open]'), 'rgb(48, 48, 48)');
          await click('[data-testid=nai-auth-dialog] header button');
          await click('[data-testid=project-list]');
          assert.equal(await background('[data-testid=project-dialog][open]'), 'rgb(48, 48, 48)');
          const dialogScheme = selector => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).colorScheme`);
          await click('[data-testid=project-backup]');
          await until(() => evaluate("!!document.querySelector('[data-testid=project-backup-dialog][open]')"));
          assert.equal(await background('[data-testid=project-backup-dialog]'), 'rgb(48, 48, 48)');
          assert.equal(await dialogScheme('[data-testid=project-backup-dialog]'), 'dark');
          await click('[data-testid=project-backup-dialog] header button');
          await click('[data-testid=project-dialog-close]');
          await click('[data-testid=open-result-trash]');
          await until(() => evaluate("!!document.querySelector('[data-testid=result-trash-dialog][open]')"));
          assert.equal(await background('[data-testid=result-trash-dialog]'), 'rgb(48, 48, 48)');
          assert.equal(await dialogScheme('[data-testid=result-trash-dialog]'), 'dark');
          await click('[data-testid=result-trash-close]');
          await openThemes();
          assert.equal(await evaluate("document.querySelector('[data-theme-option=neutral]').getAttribute('aria-pressed')"), 'true');
          await click('[aria-label="환경설정 닫기"]');
          checks.push('fresh process reopens the saved neutral palette and selected option');
          await chooseTheme('blossom');
        }
      } else if (['theme-blossom', 'theme-sky', 'theme-leaf'].includes(phase)) {
        const theme = phase.slice('theme-'.length);
        await until(() => evaluate(`!!document.querySelector('[data-workspace-theme="${theme}"] .pw-light')`));
        const saved = await evaluate("window.electron.preferences.read()");
        assert.equal(saved.workspaceTheme, theme);
        assert.equal(saved.whiteMode, true);
        await openThemes();
        const selected = await evaluate(`(() => {
          const option = document.querySelector('.workspace-theme-options [aria-pressed=true]');
          return [option.dataset.themeOption, getComputedStyle(option.firstElementChild).backgroundImage];
        })()`);
        assert.equal(selected[0], theme);
        assert.match(selected[1], /linear-gradient/);
        await click('[aria-label="환경설정 닫기"]');
        await until(() => evaluate("!document.querySelector('[data-testid=nai-auth-dialog]')"));
        const appearance = await evaluate(`(() => {
          const prompt = document.querySelector('#live-prompt');
          prompt.focus({focusVisible:true});
          const field = getComputedStyle(prompt);
          const panel = getComputedStyle(document.querySelector('.pw-header')).backgroundColor;
          const ctx = document.createElement('canvas').getContext('2d');
          function luminance(color) {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            const [r,g,b] = Array.from(ctx.getImageData(0,0,1,1).data, n => {
              const s = n / 255;
              return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
            });
            return .2126*r + .7152*g + .0722*b;
          }
          function contrast(a,b) {
            const x = luminance(a), y = luminance(b);
            return (Math.max(x,y) + .05) / (Math.min(x,y) + .05);
          }
          return {canvas:getComputedStyle(document.querySelector('.connected-canvas')).backgroundColor,
            panel, buttonBorder:contrast(getComputedStyle(document.querySelector('[data-testid=open-result-trash]')).borderTopColor,panel),
            outline:field.outlineStyle, focus:contrast(field.outlineColor,panel),
            border:contrast(field.borderTopColor,field.backgroundColor), ink:contrast(field.color,field.backgroundColor)};
        })()`);
        assert.equal(appearance.canvas, pastelColors[theme].empty);
        assert.equal(appearance.panel, {blossom:'rgb(255, 245, 248)', sky:'rgb(241, 248, 255)', leaf:'rgb(246, 250, 238)'}[theme]);
        assert.equal(appearance.outline, 'solid');
        assert.ok(appearance.focus >= 3 && appearance.buttonBorder >= 3 && appearance.border >= 3 && appearance.ink >= 4.5, JSON.stringify(appearance));
        await checkResultToolbar(evaluate, true);
        if (theme === 'leaf') {
          const window = BrowserWindow.fromWebContents(contents);
          const size = window.getContentSize();
          window.setMinimumSize(360, 500);
          window.setContentSize(390, 844);
          await until(() => evaluate('innerWidth === 390'));
          await click('.connected-mobile-switch');
          await until(() => evaluate("!!document.querySelector('[data-mobile-pane=result]')"));
          await checkResultToolbar(evaluate, true);
          window.setContentSize(...size);
          await until(() => evaluate('innerWidth === ' + size[0]));
        }
        if (process.env.SDSTUDIO_THEME_SCREENSHOTS) {
          const image = await contents.capturePage();
          fs.writeFileSync(path.join(process.env.SDSTUDIO_THEME_SCREENSHOTS, theme + '.png'), image.toPNG());
        }
        checks.push(theme + ' reopens selected with themed empty canvas, distinct panel and readable focused input');
        if (theme === 'blossom') await chooseTheme('sky');
        if (theme === 'sky') await chooseTheme('leaf');
      } else if (phase === 'credentials' || phase === 'credentials-reopen') {
        await require('./credential-status-probe.cjs')({phase,evaluate,click,fill,until,checks});
      } else if (phase === 'saved-recipe-seed' || phase === 'saved-recipe-review') {
        await require('./saved-recipe-scope-probe.cjs')({phase, evaluate, click, until, checks, requests: () => requests});
      } else if (phase === 'recipe') {
        await require('./scene-recipe-probe.cjs')({contents,evaluate,click,fill,until,checks,requests:()=>requests});
      } else if (phase === 'recipe-reopen') {
        await require('./vibe-journal-probe.cjs')({contents,evaluate,click,fill,until,checks,reopen:true});
        assert.equal(await evaluate("document.querySelector('[data-testid=profile-select]').value"), '빠른 초안');
        assert.equal(await evaluate("document.querySelector('[data-testid=rate-1]').value"), '4');
        const summary = await evaluate("window.electron.recipeAssistant.months()");
        assert.ok(summary.saved);
        assert.ok(summary.rows.some(r => r.task === 'review' && r.calls === 2));
        assert.ok(summary.rows.some(r => r.task === 'draft' && r.model === 'gemini-reported' && r.estimated.count > 0));
        assert.ok(summary.rows.some(r => r.task === 'probe' && r.input.count === 0));
        assert.doesNotMatch(JSON.stringify(summary), /인물의 얼굴|표정 세 컷|synthetic-gemini-key|generationConfig|topP/);
        checks.push('reopen the selected profile and monthly counts without prompts, options or credentials');
        assert.equal(await evaluate("document.querySelector('[data-testid=cut-instruction]').value"), '');
        assert.equal(await evaluate("document.querySelector('[data-testid=vibe-target]').value"), '');
        assert.equal(await evaluate("!!document.querySelector('[data-testid=vibe-revision]')"), false);
        await click('.vibe-shared-instruction summary');
        assert.equal(await evaluate("document.querySelector('[data-testid=vibe-shared-instruction]').value"), '다음 요청에는 배경도 유지');
        await fill('[data-testid=cut-instruction]', '이번 컷만');
        await click('.vibe-shared-instruction button');
        assert.equal(await evaluate("document.querySelector('[data-testid=cut-instruction]').value"), '이번 컷만');
        assert.equal(await evaluate("localStorage.getItem('vibe.sharedInstruction')"), null);
        await click('[data-testid=recipe-assistant] header button');
        await click('[data-testid=open-vibe-editor]');
        assert.equal(await evaluate("document.querySelector('[data-testid=vibe-shared-instruction]').value"), '');
        await click('[data-testid=recipe-assistant] header button');
        checks.push('a new process reopens the shared instruction and clearing it preserves the current cut request');
        await click('[data-testid=open-api-settings]');
        await until(() => evaluate("!!document.querySelector('.vibe-api-settings summary')"));
        await click('.vibe-api-settings summary');
        await click('[data-testid=usage-months] summary');
        await until(() => evaluate("document.querySelectorAll('.vp-totals').length >= 4"));
        const months = await evaluate("document.querySelector('[data-testid=usage-months]').textContent");
        assert.match(months, /gemini-reported/);
        assert.match(months, /추정 비용/);
        assert.match(months, /NovelAI/);
        await evaluate("document.querySelector('[data-testid=usage-months]').scrollIntoView()");
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
          await new Promise(resolve=>setTimeout(resolve, 300));
          fs.writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.monthly.png', (await contents.capturePage()).toPNG());
        }
        checks.push('monthly usage shows drafts, revisions, probes and image review separately from Anlas');
        await require('./compatible-ui-probe.cjs')({contents,evaluate,click,fill,until,checks});
      } else if (phase === 'trash') {
        await require('./workspace-trash-ui-probe.cjs')({contents,evaluate,click,fill,until,checks,profile,requestCount:()=>requests});
      } else if (phase === 'img2img') {
        await require('./variation-ui-probe.cjs')({evaluate, click, fill, until, checks, requestCount: () => requests});
      } else if (phase === 'reference') {
        await require('./reference-ui-probe.cjs')({ contents, evaluate, click, fill, until, checks, requestCount: () => requests,
          setLock: (id) => { lock = path.join(profile, 'projects-v1', id, 'write.lock'); } });
      } else if (phase === 'queue-errors') {
        const set = await evaluate(
          "window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)",
        );
        assert.equal(set.ok, true);
        assert.equal(await evaluate("!document.querySelector('#live-queue-details').hidden"), true);
        await evaluate(
          "document.querySelectorAll('[data-queue-scene]').forEach(c=>c.click())",
        );
        await fill('#live-interval', '0');
        await fill('#live-repeats', '2');
        const confirm = async () => {
          await until(() =>
            evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
          );
          assert.equal(
            await evaluate(
              "document.querySelector('[data-testid=send-live-queue]').disabled",
            ),
            false,
          );

          await click('[data-testid=send-live-queue]');
        };
        await click('[data-testid=prepare-live-queue]');
        assert.equal(requests, 0);
        await confirm();
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generation-status]').innerText.includes('요청 한도')",
          ),
        );
        assert.equal(requests, 1);
        const unsentRows = await evaluate("document.querySelectorAll('[data-queue-status=pending]').length");
        assert.ok(unsentRows > 0);
        assert.ok((await evaluate("document.querySelector('[data-testid=live-queue-progress]').textContent"))
          .endsWith('미전송 ' + unsentRows + '건'));
        // Stop only the new approval during its interval. Keep the old 429 on its row.
        await fill('#live-interval', '120');
        await click('[data-testid=retry-failed-cut]');
        await confirm();
        await until(() => evaluate("!!document.querySelector('[data-testid=stop-live-queue]:enabled') && document.querySelector('[data-testid=live-queue-progress]').textContent.includes('다음 생성')"));
        await click('[data-testid=stop-live-queue]');
        await until(() => evaluate("document.querySelector('[data-testid=generation-status]').innerText.includes('전송 전 취소')"));
        assert.doesNotMatch(await evaluate("document.querySelector('[data-testid=generation-status]').innerText"), /요청 한도/);
        assert.equal(requests, 1);
        const afterStop = (await evaluate('window.electron.generation.queueStatus()')).value.queue;
        assert.equal(afterStop.stopped, true);
        assert.equal(afterStop.items[0].error.httpStatus, 429);
        assert.equal(afterStop.items.filter(i => i.status === 'pending').length, unsentRows);
        await fill('#live-interval', '0');
        checks.push(
          'first 429 stops the queue and a cancelled retry shows the new reason without resending',
        );
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=resume-live-queue]:enabled')",
          ),
        );
        await click('[data-testid=resume-live-queue]');
        await confirm();
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generation-status]').innerText.includes('응답 기한')",
          ),
        );
        assert.equal(requests, 3);
        assert.equal(pauseStatus, true);
        assert.ok(
          !(
            await evaluate(
              "document.querySelector('[data-testid=generation-status]').innerText",
            )
          ).includes('요청 한도'),
        );
        checks.push(
          'while status polling is held, direct runQueue result displays later TIMEOUT rather than historic429',
        );
        releaseStatus();
        const listing = (await evaluate('window.electron.projects.list()'))
            .value,
          id = listing[0].id;
        const manifest = path.join(profile, 'projects-v1', id, 'project.json');
        lock = path.join(profile, 'projects-v1', id, 'write.lock');
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=resume-live-queue]:enabled')",
          ),
        );
        await click('[data-testid=resume-live-queue]');
        await confirm();
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=retry-result-save]') && !document.querySelector('[data-testid=retry-result-save]').disabled",
          ),
        );
        assert.equal(pauseStatus, true);
        assert.equal(requests, 4);
        assert.ok(
          (
            await evaluate(
              "document.querySelector('[data-testid=generation-status]').innerText",
            )
          ).includes('PNG는 받았지만'),
        );
        checks.push(
          'new result-pending and usable save-only recovery appear immediately despite historical429/TIMEOUT and held status polling',
        );
        releaseStatus();
        await click('[data-testid=save-result-new-project]');
        await until(
          async () =>
            (await evaluate('window.electron.projects.list()')).value.length ===
            2,
        );
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=project-save]').matches(':disabled')",
          ),
        );
        assert.equal(requests, 4);
        assert.equal(JSON.parse(fs.readFileSync(manifest)).images.length, 1);
        assert.equal(
          fs.readFileSync(lock, 'utf8'),
          'synthetic interrupted writer',
        );
        checks.push(
          'result-only new project storage sends no fifth request and preserves the original lock/PNG',
        );
        // Local conflict exclusion: four untransmitted jobs, two are for the changed scene.
        assert.equal(await evaluate("!document.querySelector('#live-queue-details').hidden"), true);
        await evaluate(
          "document.querySelectorAll('[data-queue-scene]').forEach((c,i)=>{if(c.checked!==(i<2))c.click()})",
        );
        await fill('#live-interval', '0');
        await fill('#live-repeats', '2');
        await click('[data-testid=prepare-live-queue]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
        );
        await evaluate(
          "Array.from(document.querySelectorAll('[data-testid=queue-confirm] button')).find(b=>b.innerText.includes('취소')).click()",
        );
        await until(() =>
          evaluate(
            "!document.querySelector('#live-scene').matches(':disabled')",
          ),
        );
        await evaluate(
          "(()=>{const c=document.querySelector('#live-scene');c.value=c.options[1].value;c.dispatchEvent(new Event('change',{bubbles:true}));})()",
        );
        await pause();
        await fill(
          '[data-testid=live-prompt]',
          'synthetic changed input for exclusion',
        );
        await click('[data-testid=resume-live-queue]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-conflict]')"),
        );
        assert.equal(
          await evaluate(
            "document.querySelector('[data-testid=exclude-conflict-scene]').disabled",
          ),
          true,
        );
        assert.ok(
          (
            await evaluate(
              "document.querySelector('[data-testid=queue-conflict]').innerText",
            )
          ).includes('2건'),
        );
        assert.equal(requests, 4);
        await click('[data-testid=exclude-conflict-confirm]');
        await click('[data-testid=exclude-conflict-scene]');
        await until(() =>
          evaluate("!document.querySelector('[data-testid=queue-conflict]')"),
        );
        const excluded = (
          await evaluate('window.electron.generation.queueStatus()')
        ).value.queue;
        assert.equal(
          excluded.items.filter((item) => item.status === 'skipped').length,
          2,
        );
        assert.equal(
          excluded.items.filter((item) => item.status === 'pending').length,
          2,
        );
        assert.equal(
          await evaluate(
            "document.querySelector('[data-testid=live-prompt]').value",
          ),
          'synthetic changed input for exclusion',
        );
        assert.equal(requests, 4);
        checks.push(
          'explicit count2 exclusion removes only conflicting unsent jobs, keeps edited input and PNGs and sends zero requests',
        );
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=resume-live-queue]:enabled')",
          ),
        );
        await click('[data-testid=resume-live-queue]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
        );
        assert.ok(
          (
            await evaluate(
              "document.querySelector('[data-testid=queue-confirm]').innerText",
            )
          ).includes('총 2회'),
        );
        assert.equal(
          await evaluate(
            "document.querySelector('[data-testid=send-live-queue]').disabled",
          ),
          false,
        );
        assert.equal(requests, 4);
        await evaluate(
          "Array.from(document.querySelectorAll('[data-testid=queue-confirm] button')).find(b=>b.innerText.includes('취소')).click()",
        );
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=clear-live-queue]').matches(':disabled')",
          ),
        );
        await click('[data-testid=clear-live-queue]');
        checks.push(
          'other unsent jobs require fresh2-request confirmation after exclusion; cancel/clear never transmits',
        );
        const window = BrowserWindow.fromWebContents(contents);
        window.setMinimumSize(360, 500);
        window.setContentSize(390, 844);
        await until(() => evaluate('innerWidth===390'));
        assert.equal(
          await evaluate('document.documentElement.scrollWidth<=innerWidth'),
          true,
        );
        checks.push(
          '390px controls remain within the viewport after failure/recovery/exclusion',
        );
      } else if (phase === 'queue') {
        const set = await evaluate(
          "window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)",
        );
        assert.equal(set.ok, true);
        assert.equal(await evaluate("!document.querySelector('#live-queue-details').hidden"), true);
        BrowserWindow.fromWebContents(contents).setContentSize(1440, 900);
        await until(() => evaluate('innerWidth===1440 && innerHeight===900'));
        const reviewLabel = () => evaluate("document.querySelector('[data-testid=prepare-live-queue]').textContent");
        const selectAll = '[data-testid=select-all-queue-scenes]';
        const clearSelection = '[data-testid=clear-queue-selection]';
        const selectionCount = () => evaluate("document.querySelector('[data-testid=queue-selection-count]').textContent");
        assert.equal(await selectionCount(), '3개 중 0개 선택');
        await click('[data-queue-scene="scene-2"]');
        assert.equal(await selectionCount(), '3개 중 1개 선택');
        assert.equal(await reviewLabel(), '선택한 씬 2장 예약 검토');
        await click(clearSelection);
        assert.equal(await selectionCount(), '3개 중 0개 선택');
        assert.ok(await evaluate("document.querySelector('[data-testid=prepare-live-queue]').matches(':disabled')"));
        await click(selectAll);
        assert.equal(await selectionCount(), '3개 중 3개 선택');
        assert.equal(await reviewLabel(), '선택한 씬 6장 예약 검토');
        const resume = '[data-testid=resume-live-queue]';
        assert.equal(await evaluate(`!!document.querySelector('${resume}')`), false);
        assert.ok(await evaluate(`(() => {
          const copies = document.querySelector('#live-repeats').getBoundingClientRect();
          const interval = document.querySelector('#live-interval').getBoundingClientRect();
          const review = document.querySelector('[data-testid=prepare-live-queue]').getBoundingClientRect();
          return copies.top === interval.top && copies.right < interval.left &&
            review.top > interval.bottom && review.left === copies.left && review.right === interval.right;
        })()`), 'both settings fit above one full-width review action');
        assert.match(await evaluate("document.querySelector('#live-queue-details').innerText"), /3개 씬 × 2장 · 10초 간격/);
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
          fs.writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.review.png', (await contents.capturePage()).toPNG());
        assert.ok(await evaluate(`(() => {
          const button = document.querySelector('[data-testid=prepare-live-queue]');
          const { left, right, top, bottom } = button.getBoundingClientRect();
          return [top + 1, bottom - 1].every(y => button.contains(document.elementFromPoint((left + right) / 2, y)));
        })()`), 'the full reservation button is visible at 1440×900');
        assert.ok(await evaluate(`(() => {
          const root = document.querySelector('.connected-workspace');
          root.style.setProperty('--user-sidebar-width', '220px');
          const copies = document.querySelector('#live-repeats').getBoundingClientRect();
          const interval = document.querySelector('#live-interval').getBoundingClientRect();
          const panel = document.querySelector('#live-queue-details');
          const fits = panel.scrollWidth <= panel.clientWidth && copies.bottom < interval.top &&
            copies.left === interval.left && copies.right === interval.right;
          root.style.removeProperty('--user-sidebar-width');
          return fits;
        })()`), 'the narrowest automation panel stacks the settings without clipping');
        assert.ok(await evaluate(`(() => {
          const root = document.querySelector('.connected-workspace');
          const settings = document.querySelector('.connected-queue-settings');
          root.style.setProperty('--user-sidebar-width', '248px');
          settings.style.fontSize = '20px';
          const copies = document.querySelector('#live-repeats').getBoundingClientRect();
          const interval = document.querySelector('#live-interval').getBoundingClientRect();
          const aligned = copies.right < interval.left && copies.top === interval.top && copies.bottom === interval.bottom;
          root.style.removeProperty('--user-sidebar-width');
          settings.style.removeProperty('font-size');
          return aligned;
        })()`), 'larger, wrapping labels keep the two inputs aligned');
        assert.ok(await evaluate("document.querySelector('[data-testid=select-all-queue-scenes]').matches(':disabled')"));
        assert.equal((await evaluate('window.electron.generation.queueStatus()')).value.queue ?? null, null);
        assert.equal(requests, 0);
        assert.equal(await evaluate("document.querySelector('#live-interval').value"), '10');
        const queueFields = () => evaluate(`['live-repeats','live-interval'].map(id => {
          const input = document.getElementById(id);
          return [input.getAttribute('aria-invalid'), getComputedStyle(input).borderTopColor];
        })`);
        const normalFields = await queueFields();
        await fill('#live-repeats', '21');
        const overLimit = await queueFields();
        assert.equal(overLimit[0][0], 'true');
        assert.notEqual(overLimit[0][1], normalFields[0][1]);
        assert.deepEqual(overLimit[1], normalFields[1]);
        assert.ok(await evaluate("document.querySelector('[data-testid=prepare-live-queue]').matches(':disabled')"));
        assert.match(await evaluate("document.querySelector('#live-queue-details').innerText"), /60장까지/);
        await fill('#live-repeats', '2');
        await fill('#live-interval', '');
        assert.deepEqual(await queueFields(), [normalFields[0], overLimit[0]]);
        assert.ok(await evaluate("document.querySelector('[data-testid=prepare-live-queue]').matches(':disabled')"));
        assert.match(await evaluate("document.querySelector('#live-queue-details').innerText"), /0~3600초/);
        await click('[data-testid=preview-queue]');
        assert.match(await evaluate("document.querySelector('[data-testid=shot-preview] footer').innerText"), /0~3600초/);
        assert.equal(await evaluate("!!document.querySelector('[data-testid=shot-review]')"), false);
        await click('[data-testid=close-shot-preview]');
        await fill('#live-interval', '1');
        assert.deepEqual(await queueFields(), normalFields);
        assert.match(await evaluate("document.querySelector('#live-queue-details').innerText"), /짧은 간격/);
        for (const [lang, title] of [['en', 'Shot preview'], ['ja', '撮影プレビュー'], ['ko', '촬영 미리보기']]) {
          await languages.change(lang);
          await click('[data-testid=preview-queue]');
          assert.equal(await evaluate("document.querySelector('#shot-preview-title').textContent"), title);
          assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('[data-shot-index] span'), el => el.textContent)"),
            ['1. Shot 1', '2. Shot 2', '3. Shot 3', '4. Shot 1', '5. Shot 2', '6. Shot 3']);
          assert.equal((await evaluate('window.electron.generation.queueStatus()')).value.queue ?? null, null);
          if (lang !== 'ko') await click('[data-testid=close-shot-preview]');
        }
        await click('[data-testid=shot-review]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
        );
        assert.equal(requests, 0);
        assert.equal(
          await evaluate(
            "document.querySelector('[data-testid=send-live-queue]').disabled",
          ),
          false,
        );
        assert.ok(
          (
            await evaluate(
              "document.querySelector('[data-testid=queue-confirm]').innerText",
            )
          ).includes('총 6회'),
        );
        const reserved = (
          await evaluate('window.electron.generation.queueStatus()')
        ).value.queue;
        assert.equal(await evaluate(`!!document.querySelector('${resume}')`), false);
        assert.equal(reserved.items.length, 6);
        assert.deepEqual(reserved.items.map(i => [i.sceneId, i.repeat]), [
          ['scene-1', 1], ['scene-2', 1], ['scene-3', 1],
          ['scene-1', 2], ['scene-2', 2], ['scene-3', 2],
        ]);
        assert.equal(await evaluate("document.querySelectorAll('[data-queue-scene]:checked').length"), 3);
        assert.equal(new Set(reserved.items.map((i) => i.seed)).size, 6);
        assert.equal(
          await evaluate(
            "!!document.querySelector('[data-testid=queue-anlas-warning]')",
          ),
          false,
        );
        checks.push(
          '3 scenes x2 preview in English, Japanese and Korean reserves nothing; confirmation shows6 requests, fixed settings and six resolved random seeds',
        );
        const sceneInputs = () => evaluate(`['live-scene','live-prompt','live-negative','live-repeats','live-interval']
          .map(id => document.getElementById(id).value)`);
        const baseline = await sceneInputs();
        for (const lang of ['en', 'ja', 'ko']) {
          await languages.change(lang);
          assert.deepEqual(await sceneInputs(), baseline);
          assert.deepEqual((await evaluate('window.electron.generation.queueStatus()')).value.queue.items, reserved.items);
          assert.match(await evaluate("document.querySelector('[data-testid=queue-confirm] h3').innerText"),
            {en:/6 requests/,ja:/リクエスト6回/,ko:/총 6회/}[lang]);
          assert.equal(requests, 0);
        }
        checks.push('same 6 queue entries, seeds, prompt and UC in English, Japanese and Korean');

        await click('[data-testid=send-live-queue]');
        await until(() => evaluate("document.querySelector('[data-testid=live-queue-progress]').textContent.includes('다음 생성')"));
        assert.equal(await evaluate(`!!document.querySelector('${resume}')`), false);
        await click('[data-testid=open-api-settings]');
        await until(() => evaluate("!!document.querySelector('[data-testid=settings-updates]:enabled')"));
        await click('[data-testid=settings-updates]');
        await until(() => evaluate("!!document.querySelector('[data-testid=check-update]')"));
        await click('[aria-label="환경설정 닫기"]');
        // Inspect an earlier result while the remaining requests are running.
        assert.equal(await evaluate("document.querySelector('.workspace-results-tray').open"), true);
        await until(() => evaluate("document.querySelectorAll('[data-queue-image]').length >= 2"));
        const inspectedId = await evaluate("document.querySelectorAll('[data-queue-image]')[1].dataset.queueImage");
        const editingScene = await evaluate("document.querySelector('#live-scene').value");
        const atPin = await evaluate(`(() => {
          document.querySelector('[data-queue-image="${inspectedId}"]').click();
          return document.querySelectorAll('[data-image-id]').length;
        })()`);
        assert.ok(requests < 6);
        assert.ok(await evaluate("document.activeElement.matches('.canvas-review-controls')"));
        await until(
          async () =>
            requests === 6 &&
            !(await evaluate('window.electron.generation.status()')).value
              .active,
        );
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=prepare-generation]').matches(':disabled')",
          ),
        );
        const listing = (await evaluate('window.electron.projects.list()'))
          .value;
        const id = listing[0].id,
          manifest = path.join(profile, 'projects-v1', id, 'project.json');
        lock = path.join(profile, 'projects-v1', id, 'write.lock');
        const saved = JSON.parse(fs.readFileSync(manifest));
        assert.equal(saved.images.length, 6);
        const inspected = `[data-image-id="${inspectedId}"]`;
        await until(() => evaluate("document.querySelectorAll('[data-image-id]').length === 6"));
        assert.ok(await evaluate("document.activeElement.matches('.canvas-review-controls')"));
        assert.equal(await evaluate("document.querySelector('#live-scene').value"), editingScene);
        assert.notEqual(saved.images.find(image => image.id === inspectedId).sceneId, editingScene);
        assert.deepEqual(await evaluate("[...document.querySelectorAll('.connected-queue-items button')].map(b => b.textContent.trim())"),
          ['Shot 1', 'Shot 2', 'Shot 3', 'Shot 1', 'Shot 2', 'Shot 3']);
        const repeatName = await evaluate("document.querySelectorAll('[data-queue-image]')[4].getAttribute('aria-label')");
        assert.ok(repeatName.includes('Shot 2 · 2회') && repeatName.includes(String(saved.images[4].seed)));
        assert.equal(await evaluate(`document.querySelector('${inspected}').getAttribute('aria-pressed')`), 'true');
        assert.equal(
          await evaluate("document.querySelector('[data-testid=follow-latest-result]').textContent.trim()"),
          `최신 결과 따라가기 (새 ${6 - atPin}장)`,
        );
        await click('[data-testid=follow-latest-result]');
        assert.equal(await evaluate(`document.querySelector('[data-image-id="${saved.images.at(-1).id}"]').getAttribute('aria-pressed')`), 'true');
        const togglePicks = '.gallery-export button[aria-pressed]';
        await click(togglePicks);
        const sceneId = saved.images.find((image) => image.id === inspectedId).sceneId;
        await evaluate(`(() => {
          const filter = document.querySelector('select[aria-label="선별할 씬"]');
          filter.value = ${JSON.stringify(sceneId)};
          filter.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        const controls = '.canvas-review-controls';
        const first = controls + ' button:first-child';
        const next = controls + ' button:nth-of-type(2)';
        const pick = controls + ' button[aria-pressed]';
        const expectCanvas = async (image, marked) => {
          await until(() => evaluate(`document.querySelector('[data-testid=generated-seed]').textContent.includes('시드 ${image.seed}') &&
            !document.querySelector('${pick}').disabled &&
            document.querySelector('${pick}').getAttribute('aria-pressed') === '${marked}'`));
          const displayed = await evaluate(`(() => {
            const context = document.createElement('canvas').getContext('2d');
            context.drawImage(document.querySelector('[data-testid=generated-png]'), 0, 0);
            return [...context.getImageData(0, 0, 1, 1).data];
          })()`);
          assert.deepEqual(displayed, [220, 40, 25 * (saved.images.indexOf(image) + 1), 255]);
        };
        const displayedIds = await evaluate("Array.from(document.querySelectorAll('.connected-history [data-image-id]'), b => b.dataset.imageId)");
        const pair = displayedIds.map(id => saved.images.find(image => image.id === id));
        assert.deepEqual(pair, saved.images.filter(image => image.sceneId === sceneId).reverse());
        const key = (selector, value, options = {}) => evaluate(`(() => {
          const target = document.querySelector(${JSON.stringify(selector)});
          target.focus();
          return target.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(value)}, ...${JSON.stringify(options)}, bubbles: true, cancelable: true }));
        })()`);
        assert.equal(pair.length, 2);
        assert.ok(await evaluate("document.querySelector('.canvas-review-controls').textContent.includes('필터 밖 컷')"));
        await click(next); // Enter the filtered list from a different scene.
        await expectCanvas(pair[0], false);
        assert.ok(await evaluate("!document.querySelector('.canvas-review-controls').textContent.includes('필터 밖 컷')"));
        assert.ok(await evaluate(`document.querySelector('${first}').disabled`));
        assert.equal(await key('#live-prompt', 'p'), true);
        assert.equal(await key('#live-prompt', 'ArrowRight'), true);
        await expectCanvas(pair[0], false);
        const koreanP = { code: 'KeyP', isComposing: true };
        assert.equal(await key('#live-prompt', 'ㅔ', koreanP), true);
        assert.equal(await key(controls, 'ㅔ', { ...koreanP, ctrlKey: true }), true);
        assert.equal(await key(controls, 'ㅔ', { ...koreanP, repeat: true }), false);
        await expectCanvas(pair[0], false);
        assert.equal(await key(controls, 'ㅔ', koreanP), false);
        await expectCanvas(pair[0], true);
        assert.equal(await key(controls, 'ArrowRight', { isComposing: true }), true);
        await expectCanvas(pair[0], true);
        assert.equal(await key(controls, 'ArrowRight'), false);
        await expectCanvas(pair[1], false);
        assert.ok(await evaluate(`document.querySelector('${next}').disabled`));
        await click(pick);
        await expectCanvas(pair[1], true);
        await click('#gallery-only-picked');
        assert.equal(await key(controls, 'ArrowLeft'), false);
        await expectCanvas(pair[0], true);
        const destination = path.join(path.dirname(profile), 'canvas-picks');
        const { dialog } = require('electron');
        const originalDialog = dialog.showSaveDialog;
        try {
          let originalNames;
          for (const lang of ['en', 'ja', 'ko']) {
            await languages.change(lang);
            const target = destination + '.' + lang + '.zip';
            dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
            await click('[data-testid=gallery-zip]');
            await until(() => evaluate("document.querySelector('[data-testid=zip-picked]')?.checked"));
            await click('[data-testid=zip-save]');
            await until(() => fs.existsSync(target));
            const zip = await JSZip.loadAsync(fs.readFileSync(target));
            const names = Object.keys(zip.files).sort();
            originalNames ??= names;
            assert.equal(names.length, 2);
            assert.deepEqual(names, originalNames);
            for (const image of pair) {
              const entry = Object.values(zip.files).find(file => file.name.endsWith(image.id + '.png'));
              assert.deepEqual(await entry.async('nodebuffer'), queuePNG(saved.images.indexOf(image) + 1));
            }
          }
          checks.push('same picks, ZIP filenames and PNG bytes in all three languages');
        } finally {
          dialog.showSaveDialog = originalDialog;
        }
        await click(next);
        await expectCanvas(pair[1], true);
        await click(pick); // This image leaves the picked-only list.
        await until(() => evaluate(`document.querySelector('${pick}').disabled && document.querySelectorAll('[data-image-id]').length === 1`));
        await click(next);
        await expectCanvas(pair[0], true);
        await click(togglePicks);
        assert.equal(await evaluate("document.querySelectorAll('[data-image-id]').length"), 6);
        await click(togglePicks);
        assert.equal(await evaluate(`document.querySelector('select[aria-label="선별할 씬"]').value`), sceneId);
        assert.equal(await evaluate("document.querySelector('#gallery-only-picked').checked"), true);
        assert.deepEqual(await evaluate("[...document.querySelectorAll('[data-image-id]')].map(b => b.dataset.imageId)"), [pair[0].id]);
        await click(togglePicks);
        checks.push('canvas pixels, scene navigation bounds, newly arrived count, shared picks and two original PNGs in the export ZIP verified');

        assert.deepEqual(
          saved.images.map((i) => i.sceneId),
          reserved.items.map((i) => i.sceneId),
        );
        assert.deepEqual(
          saved.images.map((i) => i.seed),
          reserved.items.map((i) => i.seed),
        );
        saved.images.forEach((i, index) =>
          assert.deepEqual(
            fs.readFileSync(
              path.join(
                profile,
                'projects-v1',
                id,
                'images',
                i.sha256 + '.png',
              ),
            ),
            queuePNG(index + 1),
          ),
        );
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generated-png]')?.naturalWidth===2",
          ),
        );
        checks.push(
          'real session transport/ASAR-compatible worker stores6 original PNG records in repetition-first order with the confirmed seeds',
        );
        const window = BrowserWindow.fromWebContents(contents);
        window.setContentSize(1280, 800);
        await until(() => evaluate('innerWidth===1280'));
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
          await evaluate("document.querySelector('.connected-queue-items').scrollIntoView({block:'nearest'})");
          await pause();
          fs.writeFileSync(
            process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.desktop.png',
            (await contents.capturePage()).toPNG(),
          );
        }
        assert.equal(await evaluate("!document.querySelector('#live-queue-details').hidden"), true);
        await until(() =>
          evaluate("!document.querySelector('#live-queue-details').hidden"),
        );
        await fill('#live-interval','0');
        const firstCheckboxes = await evaluate(
          "Array.from(document.querySelectorAll('[data-queue-scene]')).map(c=>c.checked)",
        );
        if (!firstCheckboxes.every(Boolean))
          await evaluate(
            "document.querySelectorAll('[data-queue-scene]').forEach(c=>{if(!c.checked)c.click()})",
          );
        await click('[data-testid=prepare-live-queue]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
        );

        await click('[data-testid=send-live-queue]');
        await until(() => requests === 7);
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=stop-live-queue]')"),
        );
        await click('[data-testid=stop-live-queue]');
        await until(
          async () =>
            !(await evaluate('window.electron.generation.status()')).value
              .active,
        );
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=resume-live-queue]:enabled')",
          ),
        );
        assert.ok(await evaluate(`(() => {
          const review = document.querySelector('[data-testid=prepare-live-queue]').getBoundingClientRect();
          const next = document.querySelector('${resume}').getBoundingClientRect();
          return next.top > review.bottom && next.left === review.left && next.right === review.right;
        })()`), 'stopped queue offers a separate full-width resume action');
        const stopped = (
          await evaluate('window.electron.generation.queueStatus()')
        ).value.queue;
        assert.equal(stopped.items[0].status, 'failed');
        assert.equal(stopped.items[0].error.mayHaveReachedServer, true);
        assert.equal(
          stopped.items.filter((i) => i.status === 'pending').length,
          5,
        );
        assert.equal(requests, 7);
        await click('[data-testid=retry-failed-cut]');
        await until(()=>evaluate("!!document.querySelector('[data-testid=retry-summary]')"));
        assert.equal(await evaluate("document.querySelectorAll('[data-testid=queue-confirm] li').length"),1);
        assert.match(await evaluate("document.querySelector('[data-testid=retry-summary]').textContent"),/입력 동일/);
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT) {
          await pause();
          fs.writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT+'.retry.png',(await contents.capturePage()).toPNG());
        }
        await evaluate("Array.from(document.querySelectorAll('[data-testid=queue-confirm] button')).find(b=>b.innerText.includes('취소')).click()");
        await until(()=>evaluate("!!document.querySelector('[data-testid=resume-live-queue]:enabled')"));
        assert.deepEqual((await evaluate('window.electron.generation.queueStatus()')).value.queue.items,stopped.items);
        assert.equal(requests,7);
        checks.push(
          'stop aborts the one in-flight request; five unsent tasks remain and no automatic eighth request starts',
        );
        // Regression: merely viewing a different scene and renaming the project must not invalidate unsent input.
        const changedScene = stopped.items[1].sceneId;
        await evaluate(
          `(()=>{const c=document.querySelector('#live-scene');c.value=${JSON.stringify(changedScene)};c.dispatchEvent(new Event('change',{bubbles:true}));})()`,
        );
        await pause();
        await click('[data-testid=project-list]');
        await fill('#workspace-project-name', 'renamed synthetic project');
        await click('[data-testid=project-dialog-close]');
        const originalPrompt = await evaluate(
          "document.querySelector('[data-testid=live-prompt]').value",
        );
        await fill(
          '[data-testid=live-prompt]',
          'synthetic changed reserved input',
        );
        await click('[data-testid=resume-live-queue]');
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generation-status]').innerText.includes('예약한 씬')",
          ),
        );
        const conflictMessage = await evaluate(
          "document.querySelector('[data-testid=generation-status]').innerText",
        );
        assert.ok(conflictMessage.includes(stopped.items[1].sceneName));
        assert.equal(requests, 7);
        const stillPending = (
          await evaluate('window.electron.generation.queueStatus()')
        ).value.queue;
        assert.equal(
          stillPending.items.filter((item) => item.status === 'pending').length,
          5,
        );
        checks.push(
          'changed reserved draft displays the local scene name, sends0 extra requests and preserves all5 unsent tasks',
        );
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=resume-live-queue]:enabled')",
          ),
        );
        await fill('[data-testid=live-prompt]', originalPrompt);
        await click('[data-testid=resume-live-queue]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
        );
        assert.ok(
          (
            await evaluate(
              "document.querySelector('[data-testid=queue-confirm]').innerText",
            )
          ).includes('총 5회'),
        );
        assert.equal(requests, 7);
        assert.equal(
          await evaluate(
            "document.querySelector('[data-testid=send-live-queue]').disabled",
          ),
          false,
        );
        checks.push(
          'restored draft permits5-task reconfirmation despite project rename and a different viewed scene; confirmed seeds stay unchanged',
        );

        await click('[data-testid=send-live-queue]');
        await until(
          async () =>
            requests === 12 &&
            !(await evaluate('window.electron.generation.status()')).value
              .active,
        );
        assert.equal(JSON.parse(fs.readFileSync(manifest)).images.length, 11);
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=prepare-live-queue]').matches(':disabled')",
          ),
        );
        checks.push(
          'fresh5-request confirmation resumes only unsent tasks; the cancelled request is not retried and11 PNG records remain',
        );
        // Prepare one task; the test server leaves a synthetic lock after request13 reaches it.
        await evaluate(
          "document.querySelectorAll('[data-queue-scene]').forEach((c,i)=>{if(c.checked!==(i===0))c.click()})",
        );
        await fill('#live-interval', '0');
        await fill('#live-repeats', '1');
        await click('[data-testid=prepare-live-queue]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
        );

        await click('[data-testid=send-live-queue]');
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=retry-result-save]') && !document.querySelector('[data-testid=retry-result-save]').disabled",
          ),
        );
        assert.equal(requests, 13);
        assert.equal(
          (await evaluate('window.electron.generation.status()')).value.pending,
          true,
        );
        await click('[data-testid=save-result-new-project]');
        await until(
          async () =>
            (await evaluate('window.electron.projects.list()')).value.length ===
            2,
        );
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=project-save]').matches(':disabled')",
          ),
        );
        assert.equal(requests, 13);
        assert.equal(JSON.parse(fs.readFileSync(manifest)).images.length, 11);
        assert.equal(
          fs.readFileSync(lock, 'utf8'),
          'synthetic interrupted writer',
        );
        checks.push(
          'received PNG survives queue storage failure and saves to a new project with no14th request; original lock/11 PNG records stay intact',
        );
        window.setMinimumSize(360, 500);
        window.setContentSize(390, 844);
        await until(() => evaluate('innerWidth===390'));
        assert.equal(
          await evaluate('document.documentElement.scrollWidth<=innerWidth'),
          true,
        );
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
          fs.writeFileSync(
            process.env.SDSTUDIO_GENERATION_SCREENSHOT,
            (await contents.capturePage()).toPNG(),
          );
        checks.push(
          '390px queue/confirmation/result layout has no horizontal overflow; normal app minimum size is unchanged',
        );
      } else if (phase === 'characters') {
        assert.equal(
          (
            await evaluate(
              "window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)",
            )
          ).ok,
          true,
        );
        await fill('[data-testid=live-prompt]', '2people, synthetic garden');
        await click('[data-testid=add-live-character]');
        await click('[data-testid=add-live-character]');
        const ids = await evaluate(
          "[...document.querySelectorAll('[data-character-id]')].map(c=>c.dataset.characterId)",
        );
        assert.equal(ids.length, 2);
        const tab = (fieldId) => `button[aria-controls="${fieldId}"]`;
        const charField = (index, kind) => `live-character-${ids[index]}-${kind}`;
        const switchTo = async (fieldId) => {
          await click(tab(fieldId));
          assert.ok(await evaluate(`document.getElementById('${fieldId}').checkVisibility()`));
        };
        const checkIndicator = async (fieldId, expected) => {
          assert.equal(await evaluate(`document.querySelector('${tab(fieldId)}').textContent.includes('입력됨')`), expected);
        };
        const transparent = '[data-testid=transparent-background]';
        const togglePosition = () => evaluate(`(() => {
          const checkbox = document.querySelector('${transparent}');
          if (!checkbox?.checkVisibility()) return null;
          const { x, y } = checkbox.getBoundingClientRect();
          return [x, y];
        })()`);
        const promptPosition = await togglePosition();
        assert.ok(promptPosition);
        await switchTo('live-negative');
        assert.deepEqual(await togglePosition(), promptPosition);
        await click(transparent);
        await fill('#live-negative', 'transparent background');
        assert.ok(await evaluate(`document.querySelector('.connected-scene-prompts small[role=status]').getBoundingClientRect().top >
          document.querySelector('#live-negative').getBoundingClientRect().bottom`));
        await fill('#live-negative', 'scene haze');
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
          fs.writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.uc.png', (await contents.capturePage()).toPNG());
        assert.ok(await evaluate(`(() => {
          const root = document.querySelector('.connected-workspace');
          root.style.setProperty('--user-editor-width', '240px');
          const title = document.querySelector('#scene-input-heading').getBoundingClientRect();
          const label = document.querySelector('${transparent}').closest('label').getBoundingClientRect();
          const panel = document.querySelector('.connected-scene-prompts').getBoundingClientRect();
          const fits = title.right < label.left && label.right <= panel.right && label.top < title.bottom;
          root.style.removeProperty('--user-editor-width');
          return fits;
        })()`), 'the V5 scene title and transparency control fit together at minimum width');
        await switchTo('live-prompt');
        assert.deepEqual(await togglePosition(), promptPosition);
        assert.ok(await evaluate(`document.querySelector('${transparent}').checked`));
        await click(transparent);
        await checkIndicator('live-negative', true);
        for (const kind of ['prompt', 'negative']) {
          const fieldId = charField(1, kind);
          await switchTo(fieldId);
          await fill('#' + fieldId, '{hat]');
          assert.match(await evaluate(`document.getElementById('${fieldId}-weight-notes').innerText`), /괄호/);
          await fill('#' + fieldId, '{{hat}}');
          assert.equal(await evaluate("document.querySelectorAll('.prompt-weight-notes').length"), 0);
          assert.equal(await evaluate(`document.querySelector('#${fieldId} + div [data-weight]').dataset.weight`), '1.1025');
        }
        await fill('#' + charField(1, 'negative'), 'purple beret');
        await switchTo(charField(1, 'prompt'));
        await checkIndicator(charField(1, 'negative'), true);
        await switchTo(charField(0, 'negative'));
        await checkIndicator(charField(0, 'negative'), false);
        assert.ok(await evaluate(`document.getElementById('${charField(1,'prompt')}').checkVisibility() && document.getElementById('live-prompt').checkVisibility()`));
        await switchTo(charField(0, 'prompt'));
        for (const [model, savedOnly] of [['nai-diffusion-5-full-medium', true], ['nai-diffusion-5-full', false]]) {
          await evaluate(`(()=>{const select=document.querySelector('#live-model');select.value='${model}';select.dispatchEvent(new Event('change',{bubbles:true}))})()`);
          for (const id of ['live-negative', charField(0, 'negative'), charField(1, 'negative')]) {
            assert.equal(await evaluate(`document.querySelector('${tab(id)}').textContent.includes('저장만')`), savedOnly);
          }
          assert.equal(await evaluate(`document.getElementById('${charField(1, 'negative')}').value`), 'purple beret');
        }
        await fill(`[data-character-prompt="${ids[0]}"]`, 'person, red coat');
        await fill(`[data-character-prompt="${ids[1]}"]`, 'person, blue coat');
        await click(`[data-character-delete="${ids[1]}"]`);
        await click('[data-testid=undo-live-character]');
        assert.equal(
          await evaluate(
            `document.querySelector('[data-character-prompt="${ids[1]}"]').value`,
          ),
          'person, blue coat',
        );
        await click(`[data-character-up="${ids[1]}"]`);
        await click(`[data-character-enabled="${ids[0]}"]`);
        checks.push(
          'character text survives deletion undo/reorder; disabling keeps the stored input',
        );
        await evaluate("(()=>{const s=document.querySelector('#live-model');s.value='nai-diffusion-3';s.dispatchEvent(new Event('change',{bubbles:true}))})()");
        await until(()=>evaluate("!!document.querySelector('[data-testid=disable-live-characters]')"));
        assert.equal(await togglePosition(), null);
        assert.equal(await evaluate("document.querySelector('[data-testid=disable-live-characters]').matches(':disabled')"),false);
        await click('[data-testid=disable-live-characters]');
        assert.equal(await evaluate("[...document.querySelectorAll('[data-character-enabled]')].every(c=>!c.checked)"),true);
        assert.equal(await evaluate(`document.querySelector('[data-character-prompt="${ids[1]}"]').value`),'person, blue coat');
        await evaluate("(()=>{const s=document.querySelector('#live-model');s.value='nai-diffusion-5-full';s.dispatchEvent(new Event('change',{bubbles:true}))})()");
        await click(`[data-character-enabled="${ids[1]}"]`);
        checks.push('V3 path offers a nearby disable-character action that preserves text; switching back to V5 restores editing');
        await click('[data-testid=add-live-character]');
        const waitingId = await evaluate("[...document.querySelectorAll('[data-character-id]')].at(-1).dataset.characterId");
        await fill('[data-testid=live-prompt]', '');
        await evaluate("(()=>{const s=document.querySelector('#live-quality');s.value='none';s.dispatchEvent(new Event('change',{bubbles:true}))})()");
        assert.ok((await evaluate("document.querySelector('[data-testid=live-characters]').textContent")).includes('작성 대기 1'));
        assert.ok(await evaluate(`!!document.querySelector('[data-character-waiting="${waitingId}"]')`));
        await click('[data-testid=prepare-generation]');
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generated-png]')?.naturalWidth===2",
          ),
        );
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=prepare-generation]').matches(':disabled')",
          ),
        );
        const list = await evaluate('window.electron.projects.list()');
        const first = (
          await evaluate(`window.electron.projects.open('${list.value[0].id}')`)
        ).value;
        assert.equal(first.project.version, 4);
        assert.equal(first.project.images.length, 1);
        assert.equal(
          first.project.images[0].binding.id,
          'nai-v5-characters-auto-v1',
        );
        assert.deepEqual(
          first.project.images[0].draft.characters.map((c) => [
            c.id,
            c.enabled,
          ]),
          [
            [ids[1], true],
            [ids[0], false],
            [waitingId, true],
          ],
        );
        assert.equal(
          first.project.images[0].draft.characters[1].prompt,
          'person, red coat',
        );
        assert.equal(requests, 1);
        assert.equal(first.project.images[0].draft.prompt, '');
        assert.equal(first.project.images[0].draft.characters[2].prompt, '');
        checks.push('character-only generation sends empty base without quality presets, skips waiting card, and preserves the complete draft');
        const copy = await evaluate(
          `window.electron.projects.copy('${first.project.id}','${first.revision}',${JSON.stringify({ name: 'characters (이번 결과)', selectedSceneId: first.project.selectedSceneId, scenes: first.project.scenes })})`,
        );
        assert.equal(copy.ok, true);
        assert.equal(copy.value.project.version, 4);
        checks.push(
          'one click sends paired active captions only, persists original PNG/full draft as v4, and copies without a request',
        );
        await click(`[data-character-enabled="${ids[0]}"]`);
        await fill('#live-steps', '29');
        await click('[data-testid=prepare-generation]');
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=high-steps-confirm]')",
          ),
        );
        assert.match(
          await evaluate(
            "document.querySelector('[data-testid=high-steps-confirm]').textContent",
          ),
          /캐릭터 2명/,
        );
        await click('[data-testid=cancel-high-steps]');
        await until(() =>
          evaluate(
            "!document.querySelector('#live-steps').matches(':disabled')",
          ),
        );
        await fill('#live-steps', '23');
        assert.equal(requests, 1);
        checks.push(
          'high-step confirmation includes the active character count; cancel sends nothing',
        );
        assert.equal(await evaluate("!document.querySelector('#live-queue-details').hidden"), true);
        await evaluate(
          `document.querySelector('[data-queue-scene="${first.project.selectedSceneId}"]').click()`,
        );
        await fill('#live-interval', '0');
        await fill('#live-repeats', '2');
        await click('[data-testid=prepare-live-queue]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
        );
        assert.match(
          await evaluate(
            "document.querySelector('[data-testid=queue-confirm]').textContent",
          ),
          /캐릭터 2명/,
        );
        assert.equal(requests, 1);
        await click('[data-testid=send-live-queue]');
        await until(async () =>
          (
            await evaluate('window.electron.generation.queueStatus()')
          ).value.queue?.items.every((i) => i.status === 'done'),
        );
        assert.equal(requests, 3);
        const final = (
          await evaluate(`window.electron.projects.open('${first.project.id}')`)
        ).value;
        assert.equal(final.project.images.length, 3);
        assert.deepEqual(
          final.project.images
            .slice(1)
            .map((i) => i.draft.characters.filter((c) => c.enabled && c.prompt.trim()).length),
          [2, 2],
        );
        checks.push(
          'two confirmed repetitions use the same reordered captions through the common serial generation/save path',
        );
        await evaluate(
          "document.querySelector('[data-testid=live-characters]').scrollIntoView({block:'start'})",
        );
        await pause();
        const win = BrowserWindow.fromWebContents(contents);
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
          fs.writeFileSync(
            process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.desktop.png',
            (await contents.capturePage()).toPNG(),
          );
        win.setMinimumSize(360, 500);
        win.setContentSize(390, 844);
        await until(() => evaluate('innerWidth===390'));
        assert.equal(
          await evaluate('document.documentElement.scrollWidth<=innerWidth'),
          true,
        );
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
          fs.writeFileSync(
            process.env.SDSTUDIO_GENERATION_SCREENSHOT,
            (await contents.capturePage()).toPNG(),
          );
        checks.push(
          '390px character editor and controls have no horizontal overflow',
        );
        await chooseTheme('light');
        await pause();
        assert.equal(
          await evaluate('document.documentElement.scrollWidth<=innerWidth'),
          true,
        );
        checks.push('light-theme character cards remain readable at390px');
      } else if (phase === 'offline') {
        for (const id of ['prepare-recipe', 'prepare-live-queue']) {
          const hint = await evaluate(`(() => {
            const button = document.querySelector('[data-testid="${id}"]');
            return button.disabled && document.getElementById(button.getAttribute('aria-describedby'))?.textContent;
          })()`);
          assert.match(hint, /온라인 모드/);
        }
        assert.equal(
          await evaluate(
            "document.querySelector('[data-testid=prepare-generation]').disabled",
          ),
          true,
        );
        const denied = await evaluate(
          "window.electron.generation.prepare('invalid','invalid','invalid')",
        );
        assert.equal(denied.code, 'OFFLINE');
        assert.equal(requests, 0);
        const listing = await evaluate('window.electron.projects.list()');
        const target = process.env.SDSTUDIO_IMG2IMG_SMOKE === '1' ? listing.value[0] : listing.value.find((p) =>
          p.name.includes('(이번 결과)'),
        );
        const twin = await evaluate(`window.electron.projects.create({name:${JSON.stringify(target.name)}, selectedSceneId:'scene-1',
          scenes:[{id:'scene-1',name:'동명 프로젝트',draft:{family:'v5',prompt:'',negativePrompt:'',characters:[],
          placement:'auto',resolution:'portrait',seedMode:'random',seed:'0',steps:'23',guidance:'7',qualityTags:'standard',ucPreset:'heavy'}}]})`);
        assert.equal(twin.ok, true);
        await click('[data-testid=project-list]');
        await until(() =>
          evaluate(
            `!!document.querySelector('[data-project-open="${target.id}"]')`,
          ),
        );
        for (const [id, count] of [[target.id, target.resultCount], [twin.value.project.id, 0]]) {
          const text = await evaluate(`document.querySelector('[data-project-open="${id}"]').textContent`);
          assert.ok(text.includes(target.name) && text.includes(`결과 ${count}장`) && text.includes(id.slice(0, 8)));
        }
        await click(`[data-project-open="${target.id}"]`);
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generated-png]')?.naturalWidth===2",
          ),
        );
        checks.push(
          'offline generation refuses prepare before token/network access while saved project PNG remains viewable',
        );
        await require('./png-metadata-ui-probe.cjs')({contents,evaluate,click,until,checks});
        assert.equal(requests,0,'offline metadata import is local and never sends');
        await require('./prompt-library-ui-probe.cjs')({ contents, evaluate, click, fill, until, checks });
        assert.equal(requests, 0, 'offline library never sends a generation request');
      } else if (phase === 'reopen') {
        const library = await evaluate('window.electron.promptLibrary.read()');
        if (process.env.SDSTUDIO_LIBRARY_REOPEN === '1') {
          assert.equal(library.ok, true);
          assert.equal(library.value.entries.length, 3);
          await until(() => evaluate("!!document.querySelector('select[aria-label=\"메인 프리셋 바로 적용\"] optgroup')"));
          assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('select[aria-label="메인 프리셋 바로 적용"] optgroup'),
            group => [group.label, ...Array.from(group.children, option => option.textContent)])`),
          [['즐겨찾기', 'Synthetic library main'], ['최근 적용', 'Synthetic garden background']]);
          checks.push('new PID reopens three saved presets with favorites and recent applications, without a generation request');
        }
        const list = await evaluate('window.electron.projects.list()');
        assert.equal(list.ok, true);
        const img2img = process.env.SDSTUDIO_IMG2IMG_SMOKE === '1';
        const restored = img2img ? list.value[0] : list.value.find((p) => p.name.includes('(이번 결과)'));
        assert.ok(restored);
        await click('[data-testid=project-list]');
        await until(() =>
          evaluate(
            `!!document.querySelector('[data-project-open="${restored.id}"]')`,
          ),
        );
        await click(`[data-project-open="${restored.id}"]`);
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generated-png]')?.naturalWidth===2",
          ),
        );
        const data = await evaluate(
          `window.electron.projects.open('${restored.id}')`,
        );
        assert.equal(data.value.project.images.length, (img2img || process.env.SDSTUDIO_TRASH_SMOKE === '1') ? 2 : 1);
        if (process.env.SDSTUDIO_TRASH_SMOKE === '1') {
          await until(() => evaluate("document.querySelector('.gallery-export button[aria-pressed]')?.textContent.includes('(1)')"));
          assert.equal(await evaluate("document.querySelectorAll('.gallery-mark[data-picked=true]').length"), 1);
          const original = await evaluate("document.querySelector('[data-testid=generated-png]').currentSrc");
          for (const theme of ['system', 'dark', 'light', 'neutral', 'blossom', 'sky', 'leaf']) {
            await chooseTheme(theme);
            const appearance = await evaluate(`(() => {
              const input = document.querySelector('#live-prompt');
              input.focus({focusVisible: true});
              const field = getComputedStyle(input);
              const mark = document.querySelector('.gallery-mark[data-picked=true]');
              const badge = getComputedStyle(mark);
              const image = document.querySelector('[data-testid=generated-png]');
              const preview = document.querySelector('.connected-thumbnail-preview:has(img)');
              return { src: image.currentSrc, filter: getComputedStyle(image).filter,
                mat:getComputedStyle(image.parentElement).backgroundColor,
                thumbnail:preview && getComputedStyle(preview).backgroundColor,
                field: field.backgroundColor, border: field.borderTopColor, focus: field.outlineStyle,
                mark: mark.textContent, ink: badge.color, fill: badge.backgroundColor };
            })()`);
            assert.equal(appearance.src, original);
            assert.equal(appearance.filter, 'none');
            if (pastelColors[theme]) {
              assert.equal(appearance.mat, pastelColors[theme].mat);
              assert.equal(appearance.thumbnail, appearance.mat);
            }
            await checkResultToolbar(evaluate, false);
            assert.notEqual(appearance.border, appearance.field);
            assert.equal(appearance.focus, 'solid');
            assert.equal(appearance.mark, '✓');
            assert.notEqual(appearance.ink, appearance.fill);
          }
          assert.equal(data.value.project.version,6);assert.equal(data.value.project.trashedImageIds.length,1);assert.equal(await evaluate("document.querySelectorAll('[data-image-id]').length"),1);checks.push('new PID restores v6 visibility and original bytes without resurrecting a hidden image'); }
        if (img2img) {
          assert.equal(data.value.project.version, 9);
          await until(() => evaluate("document.querySelector('[data-testid=reference-panel] img')?.naturalWidth===832"));
          assert.equal(await evaluate("document.querySelector('#variation-noise').value"), '0.1');
          await until(() => evaluate("Array.from(document.querySelectorAll('[data-testid=reference-panel] img')).filter(img=>img.naturalWidth>0).length===2"));
          checks.push('new PID restores both results, independent img2img and reference previews and noise');
        }
        if (process.env.SDSTUDIO_REFERENCE_SMOKE === '1') {
          assert.equal(data.value.project.version, 5);
          assert.equal(data.value.project.images[0].binding.id, 'nai-v5-reference-v1');
          await until(() => evaluate("document.querySelector('[data-testid=reference-panel] img')?.naturalWidth>0"));
          checks.push('new PID reopens the v5 result and the persisted reference preview without a generation request');
        }
        if (process.env.SDSTUDIO_CHARACTER_SMOKE === '1') {
          assert.equal(data.value.project.version, 4);
          assert.equal(
            data.value.project.images[0].binding.id,
            'nai-v5-characters-auto-v1',
          );
          assert.equal(
            await evaluate(
              "document.querySelectorAll('[data-character-id]').length",
            ),
            3,
          );
          assert.equal(
            await evaluate(
              "document.querySelector('[data-character-prompt]').value",
            ),
            'person, blue coat',
          );
          const cards = await evaluate("[...document.querySelectorAll('[data-character-id]')].map(c => c.dataset.characterId)");
          const blueUC = 'live-character-' + cards[0] + '-negative';
          const redUC = 'live-character-' + cards[1] + '-negative';
          assert.equal(await evaluate(`document.querySelector('button[aria-controls="${blueUC}"]').textContent.includes('입력됨')`), true);
          assert.equal(await evaluate(`document.querySelector('button[aria-controls="${redUC}"]').textContent.includes('입력됨')`), false);
          await click(`button[aria-controls="${blueUC}"]`);
          assert.deepEqual(await evaluate(`['live-negative','${blueUC}','${redUC}'].map(id => document.getElementById(id).value)`), ['scene haze', 'purple beret', '']);
          checks.push(
            'new PID restores the v4 character editor, order and result without a request',
          );
        }

        for (const image of data.value.project.images)
          assert.deepEqual(
            fs.readFileSync(
              path.join(
                profile,
                'projects-v1',
                data.value.project.id,
                'images',
                image.sha256 + '.png',
              ),
            ),
            expectedPNG,
          );
        assert.equal(requests, 0);
        checks.push(
          'new PID reopens the result-only project and decodes byte-identical PNG with no generation request',
        );
        if (process.env.SDSTUDIO_LIBRARY_REOPEN === '1')
          await require('./library-browser-probe.cjs')({ contents, evaluate, click, until, checks });
      } else {
        const set = await evaluate(
          "window.electron.naiAuth.setToken('synthetic-never-a-real-token',false)",
        );
        assert.equal(set.ok, true);
        await fill('[data-testid=live-prompt]', 'synthetic lake from UI');
        await evaluate(
          "(()=>{const s=document.querySelector('#live-seed-mode');s.value='fixed';s.dispatchEvent(new Event('change',{bubbles:true}));})()",
        );
        await fill('#live-seed', '0');
        const checkGenerateColors = async (disabled) => {
          contents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
          for (const light of [true, false]) {
            if (
              (await evaluate(
                "document.querySelector('[data-testid=connected-workspace]').classList.contains('pw-light')",
              )) !== light
            )
              await chooseTheme(light ? 'light' : 'dark');
            await pause();
            const colors = await evaluate(
              `(()=>{const b=document.querySelector('[data-testid=prepare-generation]');const s=getComputedStyle(b);return {background:s.backgroundColor,color:s.color,disabled:b.matches(':disabled')};})()`,
            );
            assert.deepEqual(
              colors,
              {
                background: light ? 'rgb(8, 123, 108)' : 'rgb(141, 216, 205)',
                color: light ? 'rgb(255, 255, 255)' : 'rgb(18, 53, 47)',
                disabled,
              },
              `Generate colors, light=${light}, disabled=${disabled}`,
            );
          }
        };
        await checkGenerateColors(false);
        const generate = async () => {
          await until(() =>
            evaluate(
              "!document.querySelector('[data-testid=prepare-generation]').matches(':disabled')",
            ),
          );
          await click('[data-testid=prepare-generation]');
          assert.equal(
            await evaluate(
              "!!document.querySelector('[data-testid=high-steps-confirm]')",
            ),
            false,
          );
        };
        await generate();
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generated-png]')?.naturalWidth===2",
          ),
        );
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=prepare-generation]').matches(':disabled')",
          ),
        );
        await checkGenerateColors(false);
        checks.push(
          'dark/light Generate colors survive completion without relying on hover',
        );
        const list = await evaluate('window.electron.projects.list()');
        const id = list.value[0].id;
        const manifest = path.join(profile, 'projects-v1', id, 'project.json');
        lock = path.join(profile, 'projects-v1', id, 'write.lock');
        const first = JSON.parse(fs.readFileSync(manifest));
        assert.equal(first.images.length, 1);
        assert.equal(first.version, 3);
        assert.deepEqual(first.images[0].binding, {
          id: 'nai-v5-full-v1',
          requestHash: firstRequestHash,
        });
        assert.equal(first.images[0].seed, 0);
        assert.deepEqual(
          fs.readFileSync(
            path.join(
              profile,
              'projects-v1',
              id,
              'images',
              first.images[0].sha256 + '.png',
            ),
          ),
          expectedPNG,
        );
        assert.equal(requests, 1);
        checks.push(
          'one Generate click saves input and sends exactly one V5 request without a confirmation checkbox',
        );
        checks.push(
          'actual Electron session transport accepts unknown MIME ZIP, worker persists original alpha/metadata PNG, renderer decodes it',
        );
        assert.equal(await evaluate("document.querySelectorAll('[data-testid=gallery-save]').length"), 1);
        assert.equal(await evaluate("!!document.querySelector('[data-testid=result-download]')"), false);
        assert.equal(await evaluate("document.querySelector('[data-testid=result-generation-info]').open"), false);
        assert.equal(await evaluate("document.querySelector('[data-testid=result-use-metadata]').checkVisibility()"), false);
        await click('[data-testid=result-generation-info] summary');
        assert.ok(await evaluate("document.querySelector('[data-testid=result-generation-info]').innerText.includes('기본 프롬프트')"));
        assert.ok(await evaluate("document.querySelector('[data-testid=result-generation-info]').innerText.includes('Euler Ancestral · Karras')"));
        await click('[data-testid=result-use-metadata]');
        await until(() => evaluate("document.querySelector('[data-testid=metadata-dialog]')?.open && !!document.querySelector('[data-testid=apply-metadata]')"));
        await click('[aria-label="메타데이터 창 닫기"]');
        assert.equal(requests,1);
        checks.push('gallery has the sole original PNG save control; canvas imports metadata without another generation request');
        await until(() =>
          evaluate(
            "!document.querySelector('#live-steps').matches(':disabled')",
          ),
        );
        await fill('#live-steps', '29');
        await click('[data-testid=prepare-generation]');
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=high-steps-confirm]')",
          ),
        );
        assert.equal(requests, 1);
        assert.match(
          await evaluate(
            "document.querySelector('[data-testid=high-steps-confirm]').textContent",
          ),
          /29스텝/,
        );
        assert.equal(
          await evaluate(
            "document.querySelector('#live-steps').matches(':disabled')",
          ),
          true,
        );
        await click('[data-testid=cancel-high-steps]');
        await until(() =>
          evaluate(
            "!document.querySelector('#live-steps').matches(':disabled')",
          ),
        );
        assert.equal(requests, 1);
        checks.push(
          '29-step preparation and explicit cancel send0 additional requests and unlock settings',
        );
        await fill('#live-steps', '28');
        await generate();
        await until(() => requests === 2);
        await checkGenerateColors(true);
        await click('[data-testid=cancel-generation]');
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generation-status]').innerText.includes('서버가 이미')",
          ),
        );
        assert.equal(JSON.parse(fs.readFileSync(manifest)).images.length, 1);
        checks.push(
          'in-flight cancel reports possible server processing, preserves input and prior PNG, no automatic retry',
        );
        await until(() =>
          evaluate(
            "!document.querySelector('#live-steps').matches(':disabled')",
          ),
        );
        await checkGenerateColors(false);
        checks.push(
          'dark/light Generate colors survive busy/disabled and cancellation with no additional request',
        );
        await fill('#live-steps', '29');
        await click('[data-testid=prepare-generation]');
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=high-steps-confirm]')",
          ),
        );
        assert.equal(requests, 2);
        await evaluate(
          "(()=>{const b=document.querySelector('[data-testid=send-high-steps]');b.click();b.click()})()",
        );
        await until(() =>
          evaluate(
            "!!document.querySelector('[data-testid=retry-result-save]')",
          ),
        );
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=retry-result-save]').disabled",
          ),
        );
        assert.equal(requests, 3);
        assert.deepEqual(sentSteps, [23, 28, 29]);
        checks.push(
          '23/28 steps remain single-click; 29-step confirmation double-click sends exactly one approved request',
        );
        assert.equal(
          fs.readFileSync(lock, 'utf8'),
          'synthetic interrupted writer',
        );
        await click('[data-testid=save-result-new-project]');
        await until(
          async () =>
            (await evaluate('window.electron.projects.list()')).value.length ===
            2,
        );
        await until(() =>
          evaluate(
            "document.querySelector('[data-testid=generation-status]').innerText==='완료'",
          ),
        );
        assert.equal(
          fs.readFileSync(lock, 'utf8'),
          'synthetic interrupted writer',
        );
        assert.equal(JSON.parse(fs.readFileSync(manifest)).images.length, 1);
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=project-save]').disabled",
          ),
        );
        assert.equal(requests, 3);
        checks.push(
          'post-response storage fault retains result; explicit new-project save preserves original lock/PNG and adds the received PNG without a fourth request',
        );
        assert.equal(await evaluate("document.querySelector('[data-testid=result-generation-info]').open"), false);
        await until(() => evaluate("!!document.querySelector('[data-testid=result-create-scene]:enabled')"));
        await click('[data-testid=result-create-scene]');
        await until(() => evaluate("document.querySelector('#live-scene').length === 2 && !document.querySelector('#live-steps').matches(':disabled')"));
        await fill('#live-steps', '23');
        assert.equal(await evaluate("!document.querySelector('#live-queue-details').hidden"), true);
        await evaluate(
          "document.querySelectorAll('[data-queue-scene]').forEach(c=>{if(!c.checked)c.click()})",
        );
        await fill('#live-interval', '0');
        await fill('#live-repeats', '1');
        await click('[data-testid=prepare-live-queue]');
        await until(() =>
          evaluate("!!document.querySelector('[data-testid=queue-confirm]')"),
        );
        assert.equal(
          await evaluate(
            "!!document.querySelector('[data-testid=queue-anlas-warning]')",
          ),
          true,
        );
        const preparedQueue = (
          await evaluate('window.electron.generation.queueStatus()')
        ).value.queue;
        assert.ok(preparedQueue.items.some((i) => i.settings.steps === 23));
        assert.ok(preparedQueue.items.some((i) => i.settings.steps === 29));
        assert.equal(requests, 3);
        await click('[data-testid=queue-confirm] button:last-of-type');
        await until(() =>
          evaluate(
            "!document.querySelector('[data-testid=prepare-generation]').matches(':disabled')",
          ),
        );
        checks.push(
          'mixed23/29-step queue displays the Anlas warning in its existing confirmation and cancel sends0',
        );
        const diag = JSON.parse(
          fs.readFileSync(
            path.join(profile, 'nai-diagnostics', 'first-response.v1.json'),
          ),
        );
        assert.equal(diag.mediaType, 'binary/octet-stream');
        assert.deepEqual(Object.keys(diag).sort(), [
          'httpStatus',
          'mediaType',
          'mediaTypeState',
          'version',
        ]);
        checks.push(
          'first response diagnostic contains only sanitized MIME/state/status/version in private profile',
        );
        await require('./workspace-layout-probe.cjs').checkGallery({ contents, evaluate, click, until, checks, profile, sourceProjectId: preparedQueue.projectId });
        await require('./png-metadata-ui-probe.cjs')({contents,evaluate,click,until,checks});
        await require('./prompt-library-ui-probe.cjs')({ contents, evaluate, click, fill, until, checks });
        assert.equal(requests,3,'metadata and library actions send no generation request');
        const messages = await evaluate('window.__flowMessages');
        const intermediate = messages.filter(message =>
          !message.startsWith('새 씬을 저장했습니다. 시드 ') &&
          /(입력을 저장|요청을 준비|PNG 원본을 저장|저장했습니다|적용했습니다|예약을 준비)/.test(message));
        assert.deepEqual(intermediate, []);
        checks.push('generation feedback contains terminal outcome/errors only; local library/metadata applications do not narrate intermediate successes');
        const window = BrowserWindow.fromWebContents(contents);
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
          fs.writeFileSync(
            process.env.SDSTUDIO_GENERATION_SCREENSHOT + '.desktop.png',
            (await contents.capturePage()).toPNG(),
          );
        window.setMinimumSize(360, 500); // Test-only layout probe; normal V3 window minimum remains 1024px.
        window.setContentSize(390, 844);
        await until(() => evaluate('innerWidth===390'));
        assert.equal(
          await evaluate('document.documentElement.scrollWidth<=innerWidth'),
          true,
        );
        if (process.env.SDSTUDIO_GENERATION_SCREENSHOT)
          fs.writeFileSync(
            process.env.SDSTUDIO_GENERATION_SCREENSHOT,
            (await contents.capturePage()).toPNG(),
          );
        checks.push(
          '390px layout probe (test-only window minimum override) has no horizontal overflow',
        );
      }
      await until(
        async () =>
          !(await evaluate('window.electron.generation.status()')).value.active,
      );
      await new Promise((r) => setTimeout(r, 650));
      app.once('will-quit', () =>
        finish(remote.length || errors.length ? 1 : 0),
      );
      BrowserWindow.fromWebContents(contents).close();
    } catch (error) {
      finish(1, error.stack);
    }
  });
});
