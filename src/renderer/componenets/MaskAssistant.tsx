import { useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { tx } from '../../interfaceLanguage';
import { maskGrid } from '../generation/maskSelection';
import startMaskWorker from '../generation/startMaskWorker';

type Point = { id: number; x: number; y: number };

function surface(width: number, height: number) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return el.getContext('2d', { willReadFrequently: true })!;
}

export default function MaskAssistant({
  source,
  stage,
  onCancel,
  onAdd,
}: {
  source: HTMLImageElement;
  stage: HTMLDivElement;
  onCancel: () => void;
  onAdd: (mask: HTMLCanvasElement) => void;
}) {
  const { width, height } = maskGrid(source.naturalWidth, source.naturalHeight);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [hints] = useState(() => surface(width, height));
  const history = useRef<ImageData[]>([]);
  const stroke = useRef<Point>();
  const pending = useRef<Worker>();
  const [exclude, setExclude] = useState(false);
  const [result, setResult] = useState<HTMLCanvasElement>();
  const [message, setMessage] = useState('');
  const [undoCount, setUndoCount] = useState(0);

  function stop() {
    const worker = pending.current;
    pending.current = undefined;
    worker?.terminate();
  }
  useLayoutEffect(() => stop, []);

  function draw(preview?: HTMLCanvasElement) {
    const ctx = overlay.current!.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);
    if (preview) ctx.drawImage(preview, 0, 0);
    ctx.drawImage(hints.canvas, 0, 0);
  }
  function invalidate() {
    stop();
    setResult(undefined);
    setMessage('');
  }
  function preview() {
    const pixels = hints.getImageData(0, 0, width, height).data;
    const marks = new Uint8Array(width * height);
    for (let i = 0; i < marks.length; i++) {
      if (pixels[4 * i + 3] >= 128)
        marks[i] = pixels[4 * i] > pixels[4 * i + 1] ? 2 : 1;
    }
    if (!marks.includes(1) || !marks.includes(2)) {
      setMessage(
        !marks.includes(1)
          ? tx('바꿀 부분 안쪽에 포함 획을 그리세요.')
          : tx('손처럼 남길 부분에 제외 획을 그리세요.'),
      );
      return;
    }
    function failed() {
      stop();
      setMessage(
        tx('초안을 만들지 못했습니다. 다시 표시하거나 브러시를 사용하세요.'),
      );
    }
    try {
      const grid = surface(width, height);
      grid.drawImage(source, 0, 0, width, height);
      const rgba = grid.getImageData(0, 0, width, height).data;
      const worker = startMaskWorker();
      pending.current = worker;
      setMessage(tx('이 기기에서 초안을 만드는 중…'));
      worker.onerror = worker.onmessageerror = () => {
        if (pending.current === worker) failed();
      };
      worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
        if (pending.current !== worker) return;
        stop();
        const image = grid.createImageData(width, height);
        for (let i = 0; i < data.length; i++) {
          if (!data[i]) continue;
          image.data[i * 4 + 1] = 197;
          image.data[i * 4 + 2] = 255;
          image.data[i * 4 + 3] = 134;
        }
        grid.putImageData(image, 0, 0);
        draw(grid.canvas);
        // Only the white binary mask can be added. The tinted overlay and
        // both types of guide stroke stay local to this editor session.
        for (let i = 0; i < data.length; i++) {
          if (data[i]) {
            image.data[i * 4] = 255;
            image.data[i * 4 + 1] = 255;
            image.data[i * 4 + 3] = 255;
          }
        }
        grid.putImageData(image, 0, 0);
        setResult(grid.canvas);
        setMessage(
          tx(
            '하늘색 영역이 추가됩니다. 빠진 곳에는 포함 획을, 번진 곳에는 제외 획을 더 그리세요.',
          ),
        );
      };
      worker.postMessage({ width, height, marks, rgba }, [
        marks.buffer,
        rgba.buffer,
      ]);
    } catch {
      failed();
    }
  }
  function paint(e: PointerEvent<HTMLCanvasElement>, start: boolean) {
    if (
      start
        ? e.button !== 0 || !!stroke.current
        : stroke.current?.id !== e.pointerId
    )
      return;
    if (start) {
      e.currentTarget.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture(e.pointerId);
      invalidate();
      if (history.current.length >= 6) history.current.shift();
      history.current.push(hints.getImageData(0, 0, width, height));
      setUndoCount(history.current.length);
    }
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) * width) / r.width;
    const y = ((e.clientY - r.top) * height) / r.height;
    hints.lineWidth = Math.max(2, Math.round(Math.min(width, height) / 64));
    hints.lineCap = 'round';
    hints.strokeStyle = hints.fillStyle = exclude ? '#ff375f' : '#15ed81';
    hints.beginPath();
    if (stroke.current) {
      hints.moveTo(stroke.current.x, stroke.current.y);
      hints.lineTo(x, y);
      hints.stroke();
    } else {
      hints.arc(x, y, hints.lineWidth / 2, 0, Math.PI * 2);
      hints.fill();
    }
    stroke.current = { id: e.pointerId, x, y };
    draw();
  }
  function finish(e: PointerEvent<HTMLCanvasElement>) {
    if (stroke.current?.id !== e.pointerId) return;
    stroke.current = undefined;
    preview();
  }
  function undo() {
    if (stroke.current) return;
    const last = history.current.pop();
    if (!last) return;
    invalidate();
    hints.putImageData(last, 0, 0);
    setUndoCount(history.current.length);
    draw();
    preview();
  }
  function cancel() {
    stop();
    onCancel();
  }
  return (
    <div
      className="mask-assist"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          undo();
        }
      }}
    >
      <div className="mask-tools">
        <button
          type="button"
          autoFocus
          className="include-mark"
          data-testid="mask-include"
          aria-pressed={!exclude}
          onClick={() => setExclude(false)}
        >
          {tx('포함 획')}
        </button>
        <button
          type="button"
          className="exclude-mark"
          data-testid="mask-exclude"
          aria-pressed={exclude}
          onClick={() => setExclude(true)}
        >
          {tx('제외 획')}
        </button>
        <button type="button" disabled={!undoCount} onClick={undo}>
          {tx('획 되돌리기')}
        </button>
        <button type="button" data-testid="cancel-mask-assist" onClick={cancel}>
          {tx('취소')}
        </button>
        <button
          type="button"
          disabled={!result}
          data-testid="apply-mask-assist"
          onClick={() => result && onAdd(result)}
        >
          {tx('마스크에 추가')}
        </button>
      </div>
      <p role="status">
        {message || tx('바꿀 부분 안쪽에 포함 획을 그리세요.')}
      </p>
      {createPortal(
        <canvas
          ref={overlay}
          tabIndex={-1}
          width={width}
          height={height}
          className="mask-guides"
          aria-label={tx('포함·제외 획 그리기')}
          onPointerDown={(e) => paint(e, true)}
          onPointerMove={(e) => paint(e, false)}
          onPointerUp={finish}
          onLostPointerCapture={finish}
        />,
        stage,
      )}
    </div>
  );
}
