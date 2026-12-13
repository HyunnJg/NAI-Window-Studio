import { tx } from '../../interfaceLanguage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import MaskAssistant from './MaskAssistant';

export interface MaskImages {
  source: Blob;
  mask?: Blob;
  width: number;
  height: number;
  result?: { imageId: string; sceneId: string; prompt: string };
}

export default function WorkspaceMaskEditor({
  images,
  onSave,
  onClose,
  allowEmpty,
  saveDisabled,
}: {
  images: MaskImages;
  allowEmpty: boolean;
  saveDisabled: boolean;
  onSave: (file: File, prompt: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLImageElement>(null);
  const [assist, setAssist] = useState<MaskImages>();
  const assisting = images === assist;
  const brushButton = useRef<HTMLButtonElement>(null);
  const assistButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<'brush' | 'assist'>();
  const history = useRef<ImageData[]>([]);
  const stroke = useRef<{ id: number; x: number; y: number }>();
  const [url, setURL] = useState('');
  const [loadedURL, setLoadedURL] = useState('');
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [eraser, setEraser] = useState(false);
  const [diameter, setDiameter] = useState(48);
  const [undoCount, setUndoCount] = useState(0);
  const [message, setMessage] = useState('');
  const [prompt, setPrompt] = useState(images.result?.prompt ?? '');
  const { width, height } = images;

  function finishAssist(target: 'brush' | 'assist') {
    returnFocus.current = target;
    setAssist(undefined);
  }
  useLayoutEffect(() => {
    if (assisting || !returnFocus.current) return;
    const button = returnFocus.current === 'brush' ? brushButton : assistButton;
    returnFocus.current = undefined;
    button.current?.focus({ preventScroll: true });
  }, [assisting]);

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    setReady(false);
    setPrompt(images.result?.prompt ?? '');
    setAssist(undefined);
    setMessage('');
    history.current = [];
    stroke.current = undefined;
    setUndoCount(0);
    canvas.current!.getContext('2d')!.clearRect(0, 0, width, height);
    const src = URL.createObjectURL(images.source);
    setURL(src);
    let live = true;
    async function load() {
      if (images.mask) {
        const bitmap = await createImageBitmap(images.mask);
        try {
          if (!live) return;
          const ctx = canvas.current!.getContext('2d')!;
          ctx.drawImage(bitmap, 0, 0);
          const pixels = ctx.getImageData(0, 0, width, height);
          for (let i = 0; i < pixels.data.length; i += 4)
            pixels.data[i + 3] = pixels.data[i];
          ctx.putImageData(pixels, 0, 0);
        } finally {
          bitmap.close();
        }
      }
      if (live) setReady(true);
    }
    load().catch(() => {
      if (live) setMessage(tx('저장된 마스크를 읽을 수 없습니다.'));
    });
    return () => {
      live = false;
      URL.revokeObjectURL(src);
      modal?.close();
    };
  }, [images, width, height]);

  function remember(ctx: CanvasRenderingContext2D) {
    const limit = Math.max(
      1,
      Math.min(12, Math.floor((24 * 1024 * 1024) / (width * height * 4))),
    );
    if (history.current.length >= limit) history.current.shift();
    history.current.push(ctx.getImageData(0, 0, width, height));
    setUndoCount(history.current.length);
  }
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * width) / rect.width,
      y: ((e.clientY - rect.top) * height) / rect.height,
    };
  }
  function paint(e: PointerEvent<HTMLCanvasElement>, start: boolean) {
    if (
      !ready ||
      assisting ||
      saving ||
      (start
        ? e.button !== 0 || !!stroke.current
        : stroke.current?.id !== e.pointerId)
    )
      return;
    const ctx = e.currentTarget.getContext('2d')!;
    const pos = point(e);
    if (start) {
      remember(ctx);
      setMessage('');
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    ctx.save();
    ctx.globalCompositeOperation = eraser ? 'destination-out' : 'source-over';
    ctx.fillStyle = 'white';
    ctx.strokeStyle = 'white';
    ctx.lineWidth = diameter;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (stroke.current) {
      ctx.moveTo(stroke.current.x, stroke.current.y);
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
    } else {
      ctx.arc(pos.x, pos.y, diameter / 2, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
    stroke.current = { id: e.pointerId, ...pos };
  }
  function undo() {
    const last = history.current.pop();
    if (last) setMessage('');
    if (last) canvas.current!.getContext('2d')!.putImageData(last, 0, 0);
    setUndoCount(history.current.length);
  }
  function addSelection(mask: HTMLCanvasElement) {
    const ctx = canvas.current!.getContext('2d')!;
    remember(ctx);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(mask, 0, 0, width, height);
    ctx.restore();
    finishAssist('brush');
    setEraser(false);
    setMessage(
      tx('초안을 추가했습니다. 브러시와 지우개로 다듬거나 되돌릴 수 있습니다.'),
    );
  }
  async function save() {
    const surface = canvas.current!;
    const pixels = surface
      .getContext('2d')!
      .getImageData(0, 0, width, height).data;
    let selected = false;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] >= 128) {
        selected = true;
        break;
      }
    }
    if (!allowEmpty && !selected) {
      setMessage(tx('다시 그릴 영역을 칠하세요.'));
      return;
    }
    setSaving(true);
    try {
      const binary = document.createElement('canvas');
      binary.width = width;
      binary.height = height;
      const ctx = binary.getContext('2d')!;
      const image = ctx.createImageData(width, height);
      for (let i = 0; i < pixels.length; i += 4) {
        const value = pixels[i + 3] >= 128 ? 255 : 0;
        image.data[i] = value;
        image.data[i + 1] = value;
        image.data[i + 2] = value;
        image.data[i + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => {
        binary.toBlob((b) => {
          if (b) resolve(b);
          else reject(Error());
        }, 'image/png');
      });
      if (
        await onSave(
          new File([blob], 'mask.png', { type: 'image/png' }),
          prompt,
        )
      )
        onClose();
      else
        setMessage(
          tx('마스크를 적용하지 못했습니다. 프로젝트 상태를 확인하세요.'),
        );
    } catch (error) {
      setMessage(
        error instanceof Error && error.message
          ? error.message
          : tx('마스크 PNG를 만들지 못했습니다.'),
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- The modal handles the undo shortcut while a brush tool has focus.
    <dialog
      className="workspace-mask-editor nai-auth"
      ref={dialog}
      onKeyDown={(e) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === 'z' &&
          !(e.target instanceof HTMLTextAreaElement) &&
          !saving &&
          !assisting
        ) {
          e.preventDefault();
          undo();
        }
      }}
      aria-label={tx('인페인팅 마스크 편집')}
      onCancel={(e) => {
        e.preventDefault();
        if (assisting) finishAssist('assist');
        else if (!saving) onClose();
      }}
    >
      <header>
        <h2>{images.result ? tx('부분 수정') : tx('인페인팅 마스크')}</h2>
        <button type="button" disabled={saving} onClick={onClose}>
          {tx('닫기')}
        </button>
      </header>
      <p>
        {assisting
          ? tx(
              '색 경계를 따라 선택합니다. 초록색은 포함, 빨간색은 제외입니다. 기존 마스크는 그대로 남습니다.',
            )
          : tx(
              '다시 그릴 영역을 칠하세요. 원본과 같은 위치에 마스크가 적용됩니다.',
            )}
      </p>
      <fieldset disabled={!ready || saving}>
        {assisting && photo.current && stage.current ? (
          <MaskAssistant
            source={photo.current}
            stage={stage.current}
            onCancel={() => finishAssist('assist')}
            onAdd={addSelection}
          />
        ) : (
          <div className="mask-tools">
            <button
              type="button"
              ref={brushButton}
              aria-pressed={!eraser}
              onClick={() => setEraser(false)}
            >
              {tx('브러시')}
            </button>
            <button
              type="button"
              aria-pressed={eraser}
              onClick={() => setEraser(true)}
            >
              {tx('지우개')}
            </button>
            <label htmlFor="mask-size">{tx('굵기 {0}px', diameter)}</label>
            <input
              id="mask-size"
              type="range"
              min="1"
              max="256"
              value={diameter}
              onChange={(e) => setDiameter(Number(e.target.value))}
            />
            <button type="button" disabled={!undoCount} onClick={undo}>
              {tx('되돌리기')}
            </button>
            <button
              type="button"
              onClick={() => {
                const ctx = canvas.current!.getContext('2d')!;
                remember(ctx);
                ctx.clearRect(0, 0, width, height);
              }}
            >
              {tx('초기화')}
            </button>
            <button
              type="button"
              ref={assistButton}
              data-testid="start-mask-assist"
              disabled={!url || loadedURL !== url}
              onClick={() => {
                if (stroke.current) return;
                setMessage('');
                setAssist(images);
              }}
            >
              {tx('영역 선택 · 실험')}
            </button>
          </div>
        )}
        <div className="mask-stage" ref={stage}>
          {url && (
            <img
              key={url}
              ref={photo}
              src={url}
              onLoad={() => setLoadedURL(url)}
              alt={tx('마스크를 그릴 원본')}
            />
          )}
          <canvas
            ref={canvas}
            width={width}
            height={height}
            aria-label={tx('다시 그릴 영역')}
            onPointerDown={(e) => paint(e, true)}
            onPointerMove={(e) => paint(e, false)}
            onPointerUp={(e) => {
              if (stroke.current?.id === e.pointerId)
                stroke.current = undefined;
            }}
            onLostPointerCapture={(e) => {
              if (stroke.current?.id === e.pointerId)
                stroke.current = undefined;
            }}
          />
        </div>
        {!assisting && images.result && (
          <>
            <label htmlFor="result-inpaint-prompt">{tx('수정 프롬프트')}</label>
            <textarea
              id="result-inpaint-prompt"
              value={prompt}
              maxLength={65536}
              onChange={(event) => setPrompt(event.target.value)}
            />
            <p>
              {tx(
                'V3 Anime · {0}×{1} · 원본과 같은 씬에 새 컷으로 저장합니다. 화질 태그와 UC 프리셋은 자동 추가하지 않습니다.',
                width,
                height,
              )}
            </p>
          </>
        )}
        {!assisting && (
          <button type="button" disabled={saveDisabled} onClick={save}>
            {images.result ? tx('부분 수정 1장 생성') : tx('마스크 적용')}
          </button>
        )}
      </fieldset>
      <p role="status">{message}</p>
    </dialog>
  );
}
