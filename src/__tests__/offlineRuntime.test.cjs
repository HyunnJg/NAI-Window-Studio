const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRuntimeOptions, allowsOfflineURL } = require('../runtimeOptions');
test('isolated profiles default offline, explicit opt-in is separate, mock always stays offline', () => {
  assert.equal(createRuntimeOptions({}, true).offline, true);
  assert.equal(
    createRuntimeOptions({ SDSTUDIO_OFFLINE: '0' }, true).offline,
    false,
  );
  assert.deepEqual(
    createRuntimeOptions({ SDSTUDIO_MOCK_BACKEND: '1', SDSTUDIO_OFFLINE: '0' }),
    { offline: true, mockBackend: true },
  );
});

test('offline policy accepts loopback but rejects remote and misleading host names', () => {
  for (const url of [
    'http://localhost:1212/',
    'ws://127.0.0.1:1212/',
    'http://[::1]/',
  ])
    assert.equal(allowsOfflineURL(url), true);
  for (const url of [
    'https://image.novelai.net/',
    'https://ip.sunho.kim/',
    'http://localhost.evil/',
    'http://localhost@evil.test/',
    'invalid',
  ])
    assert.equal(allowsOfflineURL(url), false);
});

test('main network and session inventory changes require an explicit offline review', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ts = require('typescript');
  const root = path.resolve(__dirname, '../main');
  const findings = [];
  function scan(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        scan(filename);
        continue;
      }
      if (!filename.endsWith('.ts')) continue;
      const source = ts.createSourceFile(
        filename,
        fs.readFileSync(filename, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      const relative = path.relative(root, filename).split(path.sep).join('/');
      function visit(node) {
        if (
          ts.isImportDeclaration(node) &&
          /^(node:)?(http|https|net)$|^(undici|axios)$/.test(
            node.moduleSpecifier.text,
          )
        )
          findings.push(relative + ':import:' + node.moduleSpecifier.text);
        if (ts.isCallExpression(node)) {
          const expression = node.expression.getText(source);
          if (
            expression === 'fetch' ||
            expression === 'globalThis.fetch' ||
            /\bnet\.\w+$/.test(expression)
          )
            findings.push(relative + ':' + expression);
          else if (
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === 'fetch'
          ) {
            // Keep injected fetches attributed to the IPC registration that receives them.
            const caller = ts.findAncestor(node.parent, ts.isCallExpression);
            const owner = caller ? caller.expression.getText(source) + ':' : '';
            findings.push(relative + ':' + owner + expression);
          }
          if (
            expression === 'require' &&
            node.arguments[0] &&
            /^(node:)?(http|https|net)$|^(undici|axios)$/.test(
              node.arguments[0].text || '',
            )
          )
            findings.push(relative + ':require:' + node.arguments[0].text);
        }
        if (
          ts.isPropertyAssignment(node) &&
          ['partition', 'session', 'webviewTag'].includes(
            node.name.getText(source).replace(/['"]/g, ''),
          )
        )
          findings.push(relative + ':session:' + node.name.getText(source));
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  }
  scan(root);
  // This inventory is a review tripwire, not a network sandbox or data-flow proof.
  assert.deepEqual(findings.sort(), [
    'geminiCuts.ts:fetch',
    'localai.ts:fetch',
    'localai.ts:fetch',
    'main.ts:import:node:net',
    'main.ts:net.createServer',
    'main.ts:registerDirectorTools:session.defaultSession.fetch',
    'main.ts:registerImageBalance:session.defaultSession.fetch',
    // Fixed public release metadata only. The main handler blocks offline and mock profiles.
    'main.ts:registerStudioUpdates:session.defaultSession.fetch',
    'nai/electronTransport.ts:net.request',
    'nai/electronTransport.ts:session:session',
    'nai/transport.ts:session:session',
    // Windows named pipe for an explicitly enabled session. The offline main skips registration.
    'studioMcp.ts:import:node:net',
    'studioMcp.ts:net.connect', // Self-check uses only the current session's local pipe or Unix socket.
    'studioMcp.ts:net.createServer',
    // Consent-gated GitHub release assets in the same offline-guarded session.
    'updateAsset.ts:net.request',
    'updateAsset.ts:session:session',
    // User-triggered model list only. Online/trusted before credentials and each GET.
    // Fixed provider hosts, redirect:error, no prompt, no image and no URL supplied by the renderer.
    'vibeCatalog.ts:fetch',
    // One approved image review. Recheck online and trusted before key access, Vertex auth and POST.
    'vibeReview.ts:fetch',
  ]);
});
