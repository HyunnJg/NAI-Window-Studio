import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { tx } from '../../interfaceLanguage';
import type { GenerationClient } from '../../workspaceGeneration';
import ThumbnailQueue from '../generation/thumbnailQueue';
import {
  fit, frame, link, pan, scales, zoom,
  type Camera, type Point, type Side, type Size, type View,
} from '../generation/compareCamera';

export interface ComparisonSource {
  id: string;
  number: number;
  load: () => ReturnType<GenerationClient['image']>;
}

function Pane({ side, source, camera, change, queue }: {
  side: Side; source: ComparisonSource; camera: Camera;
  change: Dispatch<SetStateAction<Camera>>; queue: ThumbnailQueue;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; start: Point; camera: Camera; view: View }>();
  const [box,setBox] = useState<Size>();
  const [image,setImage] = useState<Size>();
  const [attempt,retry] = useState(0);
  const [url,setUrl] = useState('');
  const [failed,setFailed] = useState(false);

  useLayoutEffect(() => {
    const node = stage.current!;
    const observer = new ResizeObserver(() => {
      drag.current = undefined;
      setBox({ width:node.clientWidth, height:node.clientHeight });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let objectURL = '';
    setFailed(false);
    setImage(undefined);
    setUrl('');
    queue.read(source.load, controller.signal).then(reply => {
      if (controller.signal.aborted) return;
      if (!reply.ok) { setFailed(true); return; }
      objectURL = URL.createObjectURL(new Blob([new Uint8Array(reply.value)], { type:'image/png' }));
      setUrl(objectURL);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [source,queue,attempt]);

  const view = image && box?.width && box.height ? { image, box } : undefined;
  const placement = view && frame(view,camera.step,camera.centers[side]);
  useEffect(() => {
    const node = stage.current!;
    let pixels = 0, last = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!image || !box?.width || !box.height || !e.deltaY) return;
      // A trackpad emits many tiny pixel deltas per gesture. Keep wheel notches immediate.
      if (e.deltaMode === WheelEvent.DOM_DELTA_PIXEL && Math.abs(e.deltaY) < 40) {
        if (e.timeStamp - last > 180 || pixels * e.deltaY < 0) pixels = 0;
        pixels += e.deltaY;
        last = e.timeStamp;
        if (Math.abs(pixels) < 40) return;
      }
      pixels = 0;
      const bounds = node.getBoundingClientRect();
      const pointer = { x:e.clientX-bounds.left, y:e.clientY-bounds.top };
      drag.current = undefined;
      change(c => zoom(c,-e.deltaY,{ view:{ box,image }, pointer, side }));
    };
    node.addEventListener('wheel',wheel,{passive:false});
    return () => node.removeEventListener('wheel',wheel);
  }, [box,image,side,change]);

  const label = tx('결과 {0}',source.number);
  const end = (event: React.PointerEvent) => {
    if (drag.current?.id === event.pointerId) drag.current = undefined;
  };
  return <figure>
    <figcaption>
      <b>{side ? 'B' : 'A'}</b> {label}
      {image && <span>{image.width} × {image.height}</span>}
    </figcaption>
    <div ref={stage} className="oc-stage" data-side={side} data-zoomed={!!camera.step && !!view}
      onPointerDown={e => {
        if (!view || !camera.step || e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        try { e.currentTarget.setPointerCapture(e.pointerId); }
        catch (error) {
          if (error instanceof DOMException && error.name === 'NotFoundError') return;
          throw error;
        }
        drag.current = { id:e.pointerId, camera, view, start:{ x:e.clientX,y:e.clientY } };
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId || d.camera.step !== camera.step || d.camera.linked !== camera.linked) return;
        change(pan(d.camera,side,d.view,{ x:e.clientX-d.start.x,y:e.clientY-d.start.y }));
      }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    >
      {failed ? <div className="oc-error" role="alert">
        <p>{tx('선택한 원본 이미지를 읽을 수 없습니다.')}</p>
        <button type="button" onClick={() => retry(n => n+1)}>{tx('다시 시도')}</button>
      </div> : <>
        {!image && <span role="status">{tx('컷을 불러오는 중…')}</span>}
        {url && <img src={url} alt={label} draggable={false}
          style={placement ? { width:placement.width, height:placement.height,
            transform:'translate3d(' + placement.left + 'px,' + placement.top + 'px,0)' } : { visibility:'hidden' }}
          onLoad={e => setImage({ width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight })}
          onError={() => setFailed(true)} />}
      </>}
    </div>
  </figure>;
}

function Viewer({ items, opener, close }: {
  items: ComparisonSource[]; opener: HTMLButtonElement; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [queue] = useState(() => new ThumbnailQueue());
  const [camera,change] = useState(() => fit());
  const reset = () => change(c => fit(c.linked));
  useLayoutEffect(() => {
    const node = dialog.current!;
    const parent = opener.closest('dialog');
    const top = parent?.scrollTop;
    node.showModal();
    // A removed retry button or a disabled zoom button can leave focus on body.
    const shortcut = (e: KeyboardEvent) => {
      if (!node.open || !(e.target instanceof Node) || (e.target !== document.body && !node.contains(e.target)) ||
          e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') change(c => zoom(c,1));
      else if (e.key === '-') change(c => zoom(c,-1));
      else if (e.key === '0') change(c => fit(c.linked));
      else return;
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener('keydown',shortcut,true);
    return () => {
      window.removeEventListener('keydown',shortcut,true);
      node.close();
      if (opener.isConnected) opener.focus({preventScroll:true});
      if (parent && top !== undefined) parent.scrollTop = top;
    };
  }, [opener]);

  return <dialog ref={dialog} className="original-comparison" aria-label={tx('원본 확대 비교')}
    onCancel={e => { e.stopPropagation(); e.preventDefault(); close(); }}
    onKeyDown={e => e.stopPropagation()}>
    <div className="oc-top">
      <strong>{tx('원본 확대 비교')}</strong>
      <button type="button" data-testid="compare-close" onClick={close}>{tx('닫기')}</button>
    </div>
    <div className="oc-bar">
      <div className="oc-scale">
        <button type="button" data-testid="compare-out" aria-label={tx('축소')} disabled={!camera.step}
          onClick={() => change(c => zoom(c,-1))}>−</button>
        <output aria-live="polite" title={tx('화면 맞춤 기준 배율')} aria-label={tx('화면 맞춤 기준 배율')}>{scales[camera.step]}×</output>
        <button type="button" data-testid="compare-in" aria-label={tx('확대')} disabled={camera.step === scales.length-1}
          onClick={() => change(c => zoom(c,1))}>+</button>
      </div>
      <button type="button" data-testid="compare-fit" onClick={reset}>{tx('화면 맞춤')}</button>
      <button type="button" className="oc-link" data-testid="compare-link" aria-pressed={camera.linked}
        onClick={() => change(link)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" aria-hidden="true"><path d="M9 7H7a5 5 0 0 0 0 10h2m6 0h2a5 5 0 0 0 0-10h-2M8 12h8"/></svg>
        <span>{tx('위치 동기화')}<span aria-hidden="true" style={{visibility:camera.linked ? 'visible' : 'hidden'}}> ✓</span></span>
      </button>
    </div>
    <div className="oc-panes">
      {([0,1] as const).map(i => <Pane key={i} side={i} source={items[i]} camera={camera} change={change} queue={queue} />)}
    </div>
    <div className="oc-help">
      <span>{camera.linked ? tx('드래그로 두 컷 함께 이동') : tx('드래그로 각 컷 이동')}</span>
      <span>{tx('휠 또는 + / − 확대·축소 · 0 맞춤 · Esc 닫기')}</span>
    </div>
  </dialog>;
}

export default function OriginalComparison({ sources, disabled }: {
  sources: ComparisonSource[]; disabled?: boolean;
}) {
  const [open,setOpen] = useState<{ items:ComparisonSource[]; opener:HTMLButtonElement }>();
  if (sources.length !== 2) return null;
  // Capture the two readers once. Never replace the underlying picker, its scroll or its staged selection.
  const same = open && open.items.every((item,i) => sources[i]?.id === item.id);
  return <>
    <button type="button" data-testid="compare-originals" aria-haspopup="dialog" disabled={disabled}
      onClick={e => setOpen({ items:sources, opener:e.currentTarget })}>{tx('원본 확대 비교')}</button>
    {same && <Viewer {...open} close={() => setOpen(undefined)} />}
  </>;
}
