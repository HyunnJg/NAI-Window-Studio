const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { useVibeRun, previousRun, acknowledgeRun } = require('../renderer/generation/useVibeRun');

function fixture(t) {
  const store=new Map();
  const previous=Object.getOwnPropertyDescriptor(global,'localStorage');
  Object.defineProperty(global,'localStorage',{value:{
    getItem:k=>store.get(k), setItem:(k,v)=>store.set(k,v), removeItem:k=>store.delete(k)
  },configurable:true});
  let api,view;
  function Component() { api=useVibeRun('project'); return null; }
  act(()=>{view=create(React.createElement(Component));});
  t.after(()=>{
    act(()=>view.unmount());
    if (previous) Object.defineProperty(global,'localStorage',previous);
    else delete global.localStorage;
  });
  const stops=[];
  const begin=(id,step='draft')=>{
    let resolve,allowed,result;
    act(()=>{result=api.run(id,step,async current=>{stops.push(current);return false;},canSend=>{
      allowed=canSend;
      assert.equal(canSend(),true);
      return new Promise(r=>{resolve=r;});
    });});
    return {resolve,result,allowed};
  };
  return {begin, stops, store, close:()=>act(()=>view.unmount()),
    cancel:()=>act(()=>api.cancel()), stopping:()=>api.stopping};
}

test('completion that beats stop wins and duplicate stop never targets another run',async t=>{
  const f=fixture(t);
  const first=f.begin('first');
  const answer={ok:true,value:'confirmed'};
  first.resolve(answer);
  f.cancel(); f.cancel();
  assert.ok(f.stopping());
  assert.deepEqual(f.stops,['first']);
  await act(async()=>assert.deepEqual(await first.result,{reply:answer,finishedFirst:true}));
  assert.equal(f.stopping(),false);
  assert.equal(previousRun('project'),undefined);
  const next=f.begin('next','review');
  assert.ok(!first.allowed());
  assert.ok(next.allowed());
  f.cancel();
  next.resolve({ok:false,end:'stopped',message:'local'});
  await act(async()=>assert.equal((await next.result).reply.end,'stopped'));
  assert.deepEqual(f.stops,['first','next']);
});

test('closing leaves only an unconfirmed marker and a late reply cannot erase a newer run',async t=>{
  const f=fixture(t);
  const old=f.begin('secret-ticket','review');
  f.close();
  assert.deepEqual(f.stops,['secret-ticket']);
  const marker=previousRun('project');
  assert.match(marker,/^review:/);
  assert.ok(!marker.includes('secret-ticket'));
  assert.equal(previousRun('elsewhere'),undefined);
  assert.equal(await old.result,undefined);
  assert.equal(old.allowed(),false);
  old.resolve({ok:true});
  await Promise.resolve();
  assert.equal(previousRun('project'),marker);
  acknowledgeRun('project','stale');
  assert.equal(previousRun('project'),marker);
  acknowledgeRun('project',marker);
  assert.equal(f.store.size,0);
});

test('stop deadline is unknown, never retries, and a late answer cannot finish the next request',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=fixture(t);
  const old=f.begin('slow');
  f.cancel();
  await act(async()=>{
    t.mock.timers.tick(10001);
    assert.equal((await old.result).reply.end,'unknown');
  });
  const marker=previousRun('project');
  assert.ok(marker);
  const next=f.begin('new');
  old.resolve({ok:true});
  await Promise.resolve();
  assert.ok(!old.allowed());
  assert.ok(next.allowed());
  acknowledgeRun('project',marker);
  assert.ok(previousRun('project'));
  next.resolve({ok:true});
  await act(async()=>assert.ok((await next.result).reply.ok));
  assert.deepEqual(f.stops,['slow']);
  assert.equal(previousRun('project'),undefined);
});

test('preview cancellation does not send any provider request or create a remote marker',async t=>{
  const f=fixture(t);
  const p=f.begin('local','prepare');
  f.cancel();
  assert.equal(p.allowed(),false);
  p.resolve({ok:true});
  await act(async()=>assert.equal((await p.result).reply.end,'unsent'));
  assert.equal(f.store.size,0);
});
