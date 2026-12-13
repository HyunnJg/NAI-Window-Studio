// Disposable CI only. Exercise the real verifier and installer with a one-run key,
// a local stream of the exact CI artifact, and the just-closed baseline's path.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const prepareInstaller = require('../../src/main/windowsInstaller').default;
const { WindowsUpdate } = require('../../src/main/windowsUpdate');

async function testUpgrade() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_OS, 'Windows');
  const [exe,setup] = process.argv.slice(2);
  const current = process.env.SDSTUDIO_TEST_RELEASE_VERSION;
  const { version } = require('../../package.json');
  const { privateKey,publicKey } = crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const size = fs.statSync(setup).size;
  const digest = crypto.createHash('sha256');
  for await(const chunk of fs.createReadStream(setup)) digest.update(chunk);
  const sha256 = digest.digest('hex');
  const name = 'NAI-Window-Studio-Setup-'+version+'-win-x64.exe';
  const payload = ['NAI-Window-Studio/win-x64/v1', version, name, size, sha256].join('|');
  const signature = crypto.sign('sha256',Buffer.from(payload),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  const folder = path.join(process.env.RUNNER_TEMP,'verified setup');
  const resources = path.join(process.env.RUNNER_TEMP,'resources');
  fs.mkdirSync(resources,{recursive:true});
  require('./build-update-helper.cjs')({electronPlatformName:'win32',appOutDir:process.env.RUNNER_TEMP});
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
  await update.download(version);
  assert.equal(update.status().phase,'ready');
  await update.install(version);
  assert.equal(quit,false);
  const staged = path.join(folder,'setup.exe');
  await assert.rejects(prepareInstaller(staged,'0'.repeat(64),exe,resources));
  approved = true;
  await update.install(version);
  assert.ok(quit, 'handoff did not complete: '+JSON.stringify(update.status()));
  console.log('Verified installation consent, rejected a wrong hash, and handed off the signed test candidate.');
}
testUpgrade().catch(error=>{console.error(error);process.exitCode=1;});
