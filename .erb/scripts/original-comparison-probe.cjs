const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Two resolutions of a synthetic sleeve pattern and a second pair with different aspect ratios.
exports.addImages = async (evaluate,dir,images) => {
  for (const [index,w,h] of [[29,1200,1200],[28,800,800],[0,480,720],[1,800,480]]) {
    const base64 = await evaluate(`(() => {
      const canvas = document.createElement('canvas');
      canvas.width = ${w}; canvas.height = ${h};
      const c = canvas.getContext('2d');
      c.scale(canvas.width/400,canvas.height/400);
      c.fillStyle='#f0eada'; c.fillRect(0,0,400,400);
      c.fillStyle='#c1baaa';
      for(let x=0;x<400;x+=16) for(let y=0;y<400;y+=16) c.fillRect(x+7,y+7,1.5,1.5);
      const paint = (d,color) => { c.fillStyle=color; c.fill(new Path2D(d)); };
      paint('M49 150 L101 80 165 56 Q200 123 235 56 L299 80 351 150 312 185 283 159 290 342 110 342 117 159 88 185Z','#275377');
      paint('M165 56 Q200 123 235 56 L248 61 Q200 151 152 61Z M111 310 H289 V332 H111Z','#dbab5b');
      paint('M118 133 L148 309 H112Z M282 133 L252 309 H288Z','#1a3956');
      paint('M53 145 L93 180 104 170 63 132Z M347 145 L307 180 296 170 337 132Z',
        ${index % 2} ? '#dbab5b' : '#d27459');
      for(let y=133;y<309;y+=29) paint('M200 '+y+' l5 5 -5 5 -5 -5Z','#f0d18b');
      for(let x=124;x<=278;x+=15) paint('M'+x+' 315 l6 6 -6 6 -6 -6Z','#275377');
      return canvas.toDataURL().split(',')[1];
    })()`);
    const bytes = Buffer.from(base64,'base64');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    fs.writeFileSync(path.join(dir,'images',sha256+'.png'),bytes);
    Object.assign(images[index],{ sha256, pngBytes:bytes.length });
  }
};

exports.check = async ({contents,evaluate,click,until,missing}) => {
  const launch = '[data-testid=compare-originals]';
  const close = '[data-testid=compare-close]';
  const loaded = () => until(() => evaluate("document.querySelectorAll('.oc-stage img').length === 2 && Array.from(document.querySelectorAll('.oc-stage img')).every(i=>i.naturalWidth && i.style.width)"));
  const snapshot = () => evaluate(`Array.from(document.querySelectorAll('.image-picker-pair [data-image-id]'),
    b => [b.dataset.imageId,b.getAttribute('aria-pressed')])`);
  const before = await snapshot();
  const key = key => evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:"+JSON.stringify(key)+"}))");
  const scale = () => evaluate("document.querySelector('.oc-scale output').textContent");
  const focusClick = selector => evaluate(`(() => {const button=document.querySelector('${selector}');button.focus();button.click();})()`);
  const state = () => evaluate(`Array.from(document.querySelectorAll('.oc-stage'), p => {
    const img = p.querySelector('img');
    const r = img.getBoundingClientRect(), b = p.getBoundingClientRect();
    return {x:(b.x+b.width/2-r.x)/r.width, y:(b.y+b.height/2-r.y)/r.height,
      width:r.width, h:r.height, px:img.naturalWidth, url:img.src, left:r.left, right:r.right, top:r.top, bottom:r.bottom,
      cx:Math.round(b.x+b.width/2), cy:Math.round(b.y+b.height/2), box:b.toJSON()};
  })`);
  const capture = async title => {
    if (!process.env.SDSTUDIO_GENERATION_SCREENSHOT) return;
    await new Promise(resolve => setTimeout(resolve,140));
    fs.writeFileSync(process.env.SDSTUDIO_GENERATION_SCREENSHOT+'.'+title+'.png',(await contents.capturePage()).toPNG());
  };
  const restored = async () => {
    await until(() => evaluate("!document.querySelector('.original-comparison') && document.activeElement.dataset.testid==='compare-originals'"));
    assert.deepEqual(await snapshot(),before);
  };
  await click(launch);
  await loaded();
  const initial = await state();
  assert.notEqual(initial[0].px,initial[1].px);
  assert.ok(await evaluate("document.querySelector('.original-comparison').scrollWidth <= innerWidth"));
  for(let i=0;i<7;i++) await focusClick('[data-testid=compare-in]');
  assert.equal(await scale(),'8×');
  await key('0');
  assert.equal(await scale(),'1×','keyboard after zoom button becomes disabled');
  await key('+');
  await focusClick('[data-testid=compare-out]');
  assert.equal(await scale(),'1×');
  await key('=');
  assert.equal(await scale(),'1.25×');
  await key('0');
  await evaluate(`(() => {
    const stage=document.querySelector('.oc-stage');
    for (let i=0;i<10;i++) stage.dispatchEvent(new WheelEvent('wheel',{deltaY:-4,cancelable:true}));
  })()`);
  await until(async () => (await scale())==='1.25×');
  await evaluate("document.querySelector('.oc-stage').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:999,isPrimary:true}))");
  await key('0');
  await key('+'); await key('+'); await key('+');
  await until(() => evaluate("document.querySelector('.oc-scale output').textContent==='2×'"));
  const doubled = await state();
  for(const i of [0,1]) assert.ok(Math.abs(doubled[i].width / initial[i].width - 2) < 0.002);
  if (missing) {
    assert.ok(doubled[0].box.bottom <= doubled[1].box.top);
    await click('[data-testid=compare-link]');
    await key('-');
    await until(() => evaluate("document.querySelector('.oc-scale output').textContent==='1.5×'"));
    await capture('narrow');
    await click(close);
    await restored();
    // The gallery still has the thumbnail. Reopening reads the original, so a missing file is visible.
    fs.renameSync(missing,missing+'.aside');
    try {
      await click(launch);
      await until(() => evaluate("document.querySelectorAll('.oc-error').length === 1 && !!document.querySelector('.oc-stage img')?.naturalWidth"));
    } finally { fs.renameSync(missing+'.aside',missing); }
    await focusClick('.oc-error button');
    await loaded();
    await key('+');
    assert.equal(await scale(),'1.25×');
    await click(close);
    await restored();
    return;
  }
  contents.debugger.attach('1.3');
  try {
    const {cx:x,cy:y} = doubled[0];
    const mouse = (type,dx,dy,buttons) => contents.debugger.sendCommand('Input.dispatchMouseEvent',
      {type,x:x+dx,y:y+dy,button:'left',buttons,clickCount:1});
    const drag = async (dx,dy) => {
      await mouse('mouseMoved',0,0,0);
      await mouse('mousePressed',0,0,1);
      await evaluate("document.querySelector('.oc-stage').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:999}))");
      await mouse('mouseMoved',dx,dy,1);
      await mouse('mouseReleased',dx,dy,0);
    };
    await drag(68,60);
    await until(async () => (await state())[0].x < .48);
    const [a,b] = await state();
    assert.ok(Math.abs(b.x-.5)<.001 && Math.abs(b.y-.5)<.001);
    await click('[data-testid=compare-link]');
    await drag(82,30);
    await until(async () => (await state())[0].x < a.x-.01);
    const [c,d] = await state();
    assert.ok(Math.abs(c.x-d.x)<.001 && Math.abs(c.y-d.y)<.001);
    await capture('paired');
    await key('Delete');
    await key('0');
    await until(() => evaluate("document.querySelector('.oc-scale output').textContent==='1×'"));
    await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY:-120});
    await until(() => evaluate("document.querySelector('.oc-scale output').textContent!=='1×'"));
    await click('[data-testid=compare-fit]');
    assert.deepEqual(await state(),initial);
  } finally { contents.debugger.detach(); }
  contents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  contents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await restored();
  for (const row of initial) await until(() => evaluate("!window.__layoutURLs.has("+JSON.stringify(row.url)+")"));
  await evaluate("document.querySelector('[data-testid=compare-originals]').click()");
  await until(() => evaluate("!!document.querySelector('[data-testid=compare-close]')"));
  await click(close);
  await restored();
};
