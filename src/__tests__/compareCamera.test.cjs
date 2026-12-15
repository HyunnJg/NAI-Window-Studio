const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fit, frame, link, pan, scales, zoom } = require('../renderer/generation/compareCamera');

const large = { box:{width:500,height:400}, image:{width:800,height:1200} };
const small = { box:large.box, image:{width:320,height:480} };
const wide = { box:large.box, image:{width:1600,height:500} };
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-7, a+' != '+b);

test('fit uses a shared relative scale and zoom stays anchored under the pointer', () => {
  const start = fit();
  const point = {x:165,y:245};
  const next = zoom(start,1,{side:0,view:large,pointer:point});
  const a = frame(large,0,start.centers[0]);
  const b = frame(large,next.step,next.centers[0]);
  close(a.height,400);
  close(b.height,500);
  close((point.y-a.top)/a.height,(point.y-b.top)/b.height);
  const other = frame(small,next.step,next.centers[0]);
  close(other.width,b.width);
  close(other.height,b.height);
  close(other.top,b.top);
  assert.deepEqual(zoom(next,-1),start);
  let c = start;
  for (let i=0;i<50;i++) c = zoom(c,1);
  assert.equal(scales[c.step],8);
});

test('drag is independent until linked, then uses the last side and preserves the other when unlinked', () => {
  const initial = {...fit(),step:4};
  const moved = pan(initial,1,small,{x:-80,y:95});
  assert.deepEqual(moved.centers[0],initial.centers[0]);
  assert.notDeepEqual(moved.centers[0],moved.centers[1]);
  const same = link(moved);
  assert.deepEqual(same.centers[0],moved.centers[1]);
  const both = pan(same,0,large,{x:105,y:-70});
  assert.deepEqual(both.centers[0],both.centers[1]);
  const single = pan(link(both),1,small,{x:120,y:15});
  assert.deepEqual(single.centers[0],both.centers[0]);
  assert.notDeepEqual(single.centers[1],both.centers[1]);
});

test('mixed aspect ratios, extreme drags and resize never expose margins beyond fit', () => {
  for (const view of [large,wide,small,{...wide,box:{width:378,height:180}}]) {
    for (const [step] of scales.entries()) {
      for (const x of [-1e6,1e6]) {
        const c = pan({...fit(true),step},0,large,{x,y:-x});
        const f = frame(view,step,c.centers[1]);
        for (const [pos,length,bound] of [[f.left,f.width,view.box.width],[f.top,f.height,view.box.height]]) {
          if (length < bound) close(pos,(bound-length)/2);
          else assert.ok(pos <= 1e-6 && pos+length >= bound-1e-6);
        }
      }
    }
  }
});
