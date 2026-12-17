// Disposable CI only. Exercise the real verifier and installer with a one-run key,
// a local stream of the exact CI artifact, and the just-closed baseline's path.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

async function testUpgrade() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_OS, 'Windows');
  const [exe,setup,forwardVersion] = process.argv.slice(2);
  const candidate = require('../../package.json').version;
  const current = forwardVersion ? candidate : process.env.SDSTUDIO_TEST_RELEASE_VERSION;
  const version = forwardVersion || candidate;
  const baseline = path.resolve(__dirname, forwardVersion ? '../..' : '../../release/build/update-baseline');
  assert.equal(require(path.join(baseline, 'release/app/package.json')).version, current);
  const prepareInstaller = require(path.join(baseline, 'src/main/windowsInstaller')).default;
  const { createUpdates } = require(path.join(baseline, 'src/main/studioUpdates'));
  const { WindowsUpdate } = require(path.join(baseline, 'src/main/windowsUpdate'));
  const { privateKey,publicKey } = crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const size = fs.statSync(setup).size;
  const digest = crypto.createHash('sha256');
  for await(const chunk of fs.createReadStream(setup)) digest.update(chunk);
  const sha256 = digest.digest('hex');
  const name = 'NAI-Window-Studio-Setup-'+version+'-win-x64.exe';
  const payload = ['NAI-Window-Studio/win-x64/v1', version, name, size, sha256].join('|');
  const signature = crypto.sign('sha256',Buffer.from(payload),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  const folder = path.join(process.env.RUNNER_TEMP,'verified setup');
  const resources = path.join(path.dirname(exe), 'resources');
  assert.ok(fs.statSync(path.join(resources, 'StudioUpdate.exe')).isFile());
  const spki = require(path.join(baseline, 'src/main/updatePublicKey.json')).spki;
  assert.ok(fs.readFileSync(path.join(resources, 'app.asar')).includes(spki),
    'The installed updater must contain the expected public key');
  console.log('Using the ' + current + ' updater sources and installed StudioUpdate.exe for ' + version);
  let quit = false;
  let approved = false;
  const update = new WindowsUpdate({
    folder,current,key:publicKey,busy:()=>false,approve:async()=>approved,
    download:async(url,signal,receive)=>{
      if(url.endsWith('.json')) receive(Buffer.from(JSON.stringify({version,name,size,sha256,signature})));
      else {
        assert.ok(url.endsWith('/'+name));
        for await(const chunk of fs.createReadStream(setup,{signal})) receive(chunk);
      }
    },
    prepare:(file,hash)=>prepareInstaller(file,hash,exe,resources),
    quit:()=>{quit=true;},
  });
  let lookups = 0;
  const updates = createUpdates({
    windows: update, file: path.join(process.env.RUNNER_TEMP, 'check-prefs.json'),
    current, offline: false, packaged: true,
    openExternal: async () => assert.fail('External navigation'),
    request: async () => {
      lookups++;
      return Response.json({ tag_name: 'v' + version, draft: false, prerelease: false });
    },
  });
  await updates.check('startup');
  assert.equal(lookups, 0);
  assert.ok((await updates.setAutomatic(true)).automatic);
  assert.ok((await updates.transfer('enable')).automaticDownload);
  assert.ok((await updates.check('startup')).available);
  const deadline = Date.now() + 60000;
  while (update.status().phase === 'downloading' && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(update.status().phase, 'ready', JSON.stringify(update.status()));
  assert.equal(quit, false);
  await updates.check('startup');
  assert.equal(lookups, 1);
  console.log('Verified opt-in automatic download, daily startup check and no automatic installation.');
  await updates.transfer('install');
  assert.equal(quit,false);
  const staged = path.join(folder,'setup.exe');
  await assert.rejects(prepareInstaller(staged,'0'.repeat(64),exe,resources));
  approved = true;
  await updates.transfer('install');
  assert.ok(quit, 'handoff did not complete: '+JSON.stringify(update.status()));
  console.log('Verified installation consent, rejected a wrong hash, and handed off the signed test candidate.');
}
testUpgrade().catch(error=>{console.error(error);process.exitCode=1;});
