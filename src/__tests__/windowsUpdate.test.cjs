const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {WindowsUpdate} = require('../main/windowsUpdate');
const {trustedRedirect,validateManifest,manifestName} = require('../main/signedUpdate');
const {createUpdates} = require('../main/studioUpdates');
const {privateKey,publicKey} = crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const bytes = Buffer.from('synthetic installer');
const version = '3.1.24';
const current = '3.1.23';
const name = 'NAI-Window-Studio-Setup-'+version+'-win-x64.exe';
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const payload = ['NAI-Window-Studio/win-x64/v1',version,name,bytes.length,sha256].join('|');
const signature = crypto.sign('sha256',Buffer.from(payload),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
const manifest = {version,name,size:bytes.length,sha256,signature};
const encode = (data=manifest)=>Buffer.from(JSON.stringify(data));
const base = 'https://github.com/HyunnJg/NAI-Window-Studio/releases/download/v'+version+'/';

function fixture(t,overrides={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-update-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const folder=path.join(root,'updates-v1');
  const calls=[];
  const options={
    current,folder,key:publicKey,busy:()=>false,
    download:async(url,signal,receive)=>{
      calls.push(url);
      if(url===base+manifestName)receive(encode());
      else {
        assert.equal(url,base+name);
        receive(bytes.subarray(0,4));
        receive(bytes.subarray(4));
      }
    },
    approve:async v=>{calls.push(v);return true;},
    prepare:async(file,digest)=>{
      assert.deepEqual(fs.readFileSync(file),bytes);
      assert.equal(digest,sha256);
      return go=>calls.push(go?'install':'stop');
    },
    quit:()=>calls.push('quit'),
    ...overrides,
  };
  const windows=new WindowsUpdate(options);
  const settings={
    current,windows,packaged:true,offline:false,file:path.join(root,'prefs.json'),
    request:async()=>Response.json({tag_name:'v'+version,draft:false,prerelease:false,
      assets:[{browser_download_url:'https://invalid.invalid/file'}]}),
  };
  return {calls,options,windows,settings,folder};
}

test('only the release CDN and repository asset path can receive one redirect',()=>{
  const cdn='https://release-assets.githubusercontent.com/github-production-release-asset/1465126582/1234-5678';
  assert.ok(trustedRedirect(cdn+'?test=1'));
  for(const bad of ['no url',cdn.replace('https','http'),cdn.replace('1465126582','999'),cdn.replace('.com/','.com.invalid/'),cdn.replace('//','//user@')])assert.equal(trustedRedirect(bad),false);
});

test('the trusted key, exact release and every signed field are required',()=>{
  assert.deepEqual(validateManifest(encode(),current,version,publicKey),manifest);
  assert.throws(()=>validateManifest(encode(),current,version));
  for(const change of [{sha256:'0'.repeat(64)},{size:10},{name:'..\\test.exe'},{version:'3.1.25'},{signature:'A'.repeat(86)+'=='}])
    assert.throws(()=>validateManifest(encode({...manifest,...change}),current,version,publicKey));
  assert.throws(()=>validateManifest(encode(),current,'3.1.25',publicKey));
  assert.throws(()=>validateManifest(encode(),version,version,publicKey));
});

test('reject downgrade, unsigned metadata, oversized input and installer mismatch without leaving setup files',async t=>{
  for(const [metadata,data] of [[encode({...manifest,signature:''}),bytes],[Buffer.alloc(4097),bytes],[encode(),Buffer.from('X'.repeat(bytes.length))],[encode(),Buffer.alloc(100)],[encode(),Buffer.alloc(2)]]){
    const {windows,folder,calls}=fixture(t,{download:async(url,signal,receive)=>{calls.push(url);receive(url.endsWith('.json')?metadata:data);}});
    for(const old of ['3.1.22',current,'3.2.1-rc.1','..\\evil'])await windows.download(old);
    assert.deepEqual(calls,[]);
    await windows.download(version);
    assert.equal(windows.status().problem,'invalid');
    assert.equal(calls.length,metadata.equals(encode())?2:1);
    assert.ok(!fs.existsSync(folder)||!fs.readdirSync(folder).length);
  }
});

test('download never implies install, confirmation can be declined, blocked or invalidated',async t=>{
  const {windows,calls,options,folder}=fixture(t);
  await windows.download(version);
  assert.deepEqual(calls,[base+manifestName,base+name]);
  assert.equal(windows.status().phase,'ready');
  options.busy=()=>true;
  await windows.install(version);
  assert.equal(windows.status().problem,'busy');
  options.busy=()=>false;
  const approve=options.approve;
  options.approve=async()=>false;
  await windows.install(version);
  assert.equal(calls.length,2);
  options.approve=approve;
  let idle=true;
  options.busy=()=>!idle;
  const prepare=options.prepare;
  options.prepare=(...args)=>{idle=false;return prepare(...args);};
  await windows.install(version);
  assert.equal(calls.at(-1),'stop');
  idle=true;
  fs.writeFileSync(path.join(folder,manifestName),encode({...manifest,size:1}));
  await windows.install(version);
  assert.equal(windows.status().problem,'invalid');
  assert.equal(calls.includes('quit'),false);
});

test('cache survives restart, failed setup requires another approval, successful upgrade clears it',async t=>{
  const {windows,calls,options,folder}=fixture(t);
  await windows.download(version);
  const cached=new WindowsUpdate(options);
  assert.equal(cached.status().phase,'ready');
  await Promise.all([cached.install(version),cached.install(version)]);
  assert.deepEqual(calls.slice(2),[version,'install','quit']);
  const retry=new WindowsUpdate(options);
  assert.equal(retry.status().problem,'install');
  assert.deepEqual(new WindowsUpdate(options).status(),{phase:'ready',version});
  assert.equal(calls.length,5);
  new WindowsUpdate({...options,current:version});
  assert.deepEqual(fs.readdirSync(folder),[]);
});

test('startup forgets the installer marker even when a retiring executable is locked',async t=>{
  const {windows,options,folder}=fixture(t);
  await windows.download(version);
  await windows.install(version);
  fs.writeFileSync(path.join(folder,'StudioUpdate.exe'),'fixture');
  const remove=fs.rmSync;
  const lock=t.mock.method(fs,'rmSync',(file,flags)=>{
    if(path.dirname(file)===folder && file.endsWith('.exe')) {
      throw Object.assign(Error('locked'),{code:file.endsWith('setup.exe')?'EBUSY':'EPERM'});
    }
    return remove(file,flags);
  });
  try {
    assert.deepEqual(new WindowsUpdate({...options,current:version}).status(),{phase:'idle'});
    assert.deepEqual(fs.readdirSync(folder).sort(),['StudioUpdate.exe','setup.exe']);
  } finally { lock.mock.restore(); }
  new WindowsUpdate({...options,current:version});
  assert.deepEqual(fs.readdirSync(folder),[]);
});

test('failed final verification cannot quit the app and can be retried',async t=>{
  const {windows,calls,options}=fixture(t);
  await windows.download(version);
  const prepare=options.prepare;
  options.prepare=async()=>{throw Error('helper refused');};
  await windows.install(version);
  assert.equal(windows.status().problem,'install');
  assert.equal(calls.includes('quit'),false);
  options.prepare=prepare;
  await windows.download(version);
  await windows.install(version);
  assert.equal(calls.at(-1),'quit');
});

test('opt in separately, cancel during streaming, retry and disable without a startup request',async t=>{
  const {windows,settings,calls,folder,options}=fixture(t);
  const original=options.download;
  const api=createUpdates(settings);
  await api.setAutomatic(true);
  await api.check('manual');
  assert.deepEqual(calls,[]);
  await api.transfer('enable');
  const resumed=createUpdates(settings);
  assert.equal((await resumed.status()).automaticDownload,true);
  options.download=async(url,signal,receive)=>{
    if(url.endsWith('.json'))return original(url,signal,receive);
    receive(bytes.subarray(0,5));
    await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('cancel'))));
  };
  await resumed.check('manual');
  assert.equal(windows.status().received,5);
  for (const action of ['cancel','disable','opt-out']) {
    if(action!=='cancel') {
      await resumed.transfer('download');
      assert.equal(windows.status().phase,'downloading');
    }
    const result=action==='opt-out'?await resumed.setAutomatic(false):await resumed.transfer(action);
    assert.deepEqual(result.transfer,{phase:'idle',problem:'cancelled'});
    assert.deepEqual(fs.readdirSync(folder),[]);
  }
  options.download=original;
  await resumed.setAutomatic(false);
  assert.equal((await createUpdates(settings).status()).automaticDownload,false);
  await resumed.transfer('download');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(windows.status().phase,'ready');
  const offline=createUpdates({...settings,offline:true});
  for(const action of ['enable','download','install'])assert.equal((await offline.transfer(action)).error,'offline');
  assert.ok(!calls.includes('quit'));
  await assert.rejects(api.transfer('bad'));
  await assert.rejects(createUpdates({...settings,packaged:false}).transfer('download'));
});
