import { useEffect, useMemo, useRef, useState } from 'react';
import { DIRECTOR_EMOTIONS, DIRECTOR_PROMPT_LIMIT } from '../../directorTools';
import { editToolNames as tools, type EditTool as Tool } from '../../directorTools';
import type { EditedCut } from '../../workspaceProject';
import { pixelSnap, PIXEL_SNAP_MAX_SIDE } from '../generation/pixelSnap';
import prepareDirectorInput from '../generation/directorInput';
import './DirectorTools.css';

type SavedEdit = { tool: Tool; images: Blob[]; ids: string[]; sourceId?: string };
type Palette = 'off' | 'auto' | 'custom';
interface ActiveTransform {
  id: string;
  controller: AbortController;
  dispatched: boolean;
}
function stopTransform(request: ActiveTransform) {
  request.controller.abort();
  if (request.dispatched)
    window.electron.directorTools.cancel(request.id).catch(() => false);
}

const emotionLevels = [
  '보통',
  '조금 약하게',
  '약하게',
  '더 약하게',
  '아주 약하게',
  '가장 약하게',
];

function transmissionNotice(tool: Tool, offline: boolean) {
  if (tool === 'pixel-snap') return '기기에서 처리 · 0 Anlas';
  if (offline) return '서버 변환은 온라인 모드에서 사용할 수 있습니다.';
  const measured =
    tool === 'bg-removal'
      ? '512×512 (0.26 MP) 실측 20 Anlas · 832×1216 (1.01 MP) 실측 65 Anlas'
      : tool === 'lineart' || tool === 'colorize'
      ? '512×512 (0.26 MP)와 960×1024 (0.98 MP)에서 각각 실측 0 Anlas'
      : '512×512 실측 0 Anlas';
  return `이미지를 NovelAI에 전송합니다. ${measured}. 이번 요청의 정확한 차감액은 전송 전에 알 수 없습니다.`;
}

function failureMessage(code: string) {
  switch (code) {
    case 'TOKEN_MISSING':
      return 'API 토큰·연결 모드에서 NovelAI 토큰을 등록해 주세요.';
    case 'OFFLINE':
      return '서버 변환은 온라인 모드에서 사용할 수 있습니다.';
    case 'BUSY':
      return '다른 변환이 끝난 뒤 다시 시도해 주세요.';
    case 'INVALID_INPUT':
      return '입력 PNG의 크기와 선택한 옵션을 확인해 주세요.';
    case 'DIRECTOR_INVALID_REQUEST':
      return 'NovelAI가 입력을 받지 않았습니다. 이미지 크기와 도구 옵션을 확인해 주세요.';
    case 'CANCELLED':
      return '응답 대기가 중단됐습니다. 이미 전송한 요청은 Anlas가 차감될 수 있습니다.';
    case 'DIRECTOR_ACCESS_DENIED':
      return 'NovelAI가 접근을 거부했습니다. API 토큰과 계정 권한을 확인해 주세요.';
    case 'DIRECTOR_PAYMENT_REQUIRED':
      return 'NovelAI가 결제를 요청했습니다. 계정의 Anlas 잔액을 확인해 주세요.';
    case 'DIRECTOR_RATE_LIMITED':
      return 'NovelAI의 호출 한도에 도달했습니다. 잠시 뒤 다시 시도해 주세요.';
    case 'DIRECTOR_SERVICE_ERROR':
      return 'NovelAI 서버에서 오류가 발생했습니다. 다시 보내기 전에 잔액을 확인해 주세요.';
    case 'TIMEOUT':
      return '응답 시간이 초과됐습니다. 다시 보내기 전에 잔액을 확인해 주세요.';
    case 'RESPONSE_TOO_LARGE':
    case 'INVALID_IMAGE_RESPONSE':
      return '변환 결과를 읽을 수 없습니다. 다시 보내기 전에 잔액을 확인해 주세요.';
    case 'HTTP_ERROR':
      return 'NovelAI가 요청을 처리하지 못했습니다. 토큰과 잔액을 확인해 주세요.';
    default:
      return '변환을 완료하지 못했습니다. 연결 상태를 확인해 주세요.';
  }
}

async function snapImage(
  img: HTMLImageElement,
  options: Parameters<typeof pixelSnap>[1],
  signal: AbortSignal,
) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error();
  ctx.drawImage(img, 0, 0);
  const result = await pixelSnap(
    ctx.getImageData(0, 0, canvas.width, canvas.height),
    options,
    signal,
  );
  signal.throwIfAborted();
  canvas.width = result.width;
  canvas.height = result.height;
  const pixels = ctx.createImageData(result.width, result.height);
  pixels.data.set(result.data);
  ctx.putImageData(pixels, 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((png) => (png ? resolve(png) : reject(Error())), 'image/png');
  });
}

export default function DirectorTools({
  source,
  sourceId,
  sceneName,
  onSave,
  onClose,
  offline,
  onUse,
}: {
  source: Blob;
  sourceId?: string;
  sceneName?: string;
  onSave?: (tool: Tool, source: string | undefined, cuts: EditedCut[]) => Promise<void>;
  onClose: () => void;
  offline: boolean;
  onUse: (file: File) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const pending = useRef<ActiveTransform>();
  const [tool, setTool] = useState<Tool>('pixel-snap');
  const [prompt, setPrompt] = useState('');
  const [emotion, setEmotion] = useState<string>('neutral');
  const [defry, setDefry] = useState(0);
  const [palette, setPalette] = useState<Palette>('auto');
  const [colors, setColors] = useState('#201e30, #705a83, #d7a8a5, #f8e4cb');
  const [avoidOverRefining, setAvoidOverRefining] = useState(true);
  const [upscale, setUpscale] = useState(true);
  const [workingSource, setWorkingSource] = useState<Blob>();
  const input = workingSource ?? source;
  const [preview, setPreview] = useState<{
    source: Blob;
    url: string;
    png: Blob;
    width: number;
    height: number;
  }>();
  const [ready, setReady] = useState(false);
  const [transforming, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const plan = useMemo(
    () => ({ input, tool, prompt, emotion, defry, offline }),
    [input, tool, prompt, emotion, defry, offline],
  );
  const [review, setReview] = useState<typeof plan>();
  const [result, setResult] = useState<SavedEdit>();
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = transforming || saving;
  const writing = useRef(false);
  const [workingId, setWorkingId] = useState<string>();
  async function persist(edit: SavedEdit) {
    if (!onSave || writing.current) return;
    writing.current = true;
    setSaving(true);
    setError('');
    try {
      const cuts = await Promise.all(edit.images.map(async (blob, i) => ({
        id: edit.ids[i], bytes: new Uint8Array(await blob.arrayBuffer()),
      })));
      await onSave(edit.tool, edit.sourceId, cuts);
      setSaved(true);
      setStatus('결과 목록에 편집본 ' + cuts.length + '장을 저장했습니다.');
    } catch (e) {
      setError('편집본을 결과 목록에 저장하지 못했습니다. ' + (e instanceof Error ? e.message : ''));
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  const [index, setIndex] = useState(0);
  const [outputs, setOutputs] = useState<{ url: string; blob: Blob }[]>([]);
  const [outputSize, setOutputSize] = useState<{
    url: string;
    label: string;
  }>();
  const output = result?.images[index];
  const shownOutput = outputs[index];
  const outputURL =
    shownOutput && output === shownOutput.blob ? shownOutput.url : undefined;
  const outputFilename = result && `sdstudio-${result.tool}-${index + 1}.png`;
  const customPalette = colors.trim().split(/[\s,]+/);
  const validPalette =
    customPalette.length <= 64 &&
    customPalette.every((color) => /^#[0-9a-f]{6}$/i.test(color));
  const local = tool === 'pixel-snap';
  const needsReview =
    !local &&
    preview &&
    (tool === 'bg-removal' || preview.width * preview.height > 1_000_000);
  const reviewing = needsReview && review === plan;
  const inputName =
    typeof File !== 'undefined' && input instanceof File
      ? input.name
      : '작업실 이미지';
  const tooWide =
    local &&
    preview &&
    Math.max(preview.width, preview.height) > PIXEL_SNAP_MAX_SIDE;
  useEffect(() => {
    if (reviewing) reviewHeading.current?.focus?.();
  }, [reviewing]);

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => {
      modal?.close();
    };
  }, []);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    setPreview(undefined);
    setReady(false);
    setError('');
    setStatus('');
    setReview(undefined);
    setBusy(false);
    async function load() {
      try {
        const prepared = await prepareDirectorInput(input);
        if (active) {
          url = URL.createObjectURL(prepared.png);
          setPreview({ source: input, url, ...prepared });
        }
      } catch (e) {
        if (active)
          setError(e instanceof Error ? e.message : '이미지를 열 수 없습니다.');
      }
    }
    load();
    return () => {
      active = false;
      const request = pending.current;
      pending.current = undefined;
      if (request) stopTransform(request);
      if (url) URL.revokeObjectURL(url);
    };
  }, [input]);
  useEffect(() => {
    const previews = (result?.images ?? []).map((blob) => ({
      blob,
      url: URL.createObjectURL(blob),
    }));
    setOutputs(previews);
    return () => {
      previews.forEach((item) => URL.revokeObjectURL(item.url));
    };
  }, [result]);

  async function transform(confirmed = false) {
    if (
      !ready ||
      !preview ||
      preview.source !== input ||
      pending.current ||
      (local ? (palette === 'custom' && !validPalette) || tooWide : offline)
    )
      return;
    if (needsReview && !(confirmed && reviewing)) {
      setReview(plan);
      setError('');
      setStatus('');
      return;
    }
    const request: ActiveTransform = {
      id: crypto.randomUUID(),
      controller: new AbortController(),
      dispatched: false,
    };
    pending.current = request;
    setReview(undefined);
    setBusy(true);
    setError('');
    setStatus('');
    try {
      let images: Blob[];
      if (tool === 'pixel-snap') {
        images = [
          await snapImage(
            image.current!,
            {
              palette,
              customPalette,
              avoidOverRefining,
              upscale,
            },
            request.controller.signal,
          ),
        ];
      } else {
        const inputBytes = new Uint8Array(await preview.png.arrayBuffer());
        request.controller.signal.throwIfAborted();
        request.dispatched = true;
        const reply = await window.electron.directorTools.transform({
          tool,
          requestId: request.id,
          image: inputBytes,
          ...(tool === 'emotion' || tool === 'colorize'
            ? { prompt, defry }
            : {}),
          ...(tool === 'emotion' ? { emotion } : {}),
        });
        request.controller.signal.throwIfAborted();
        if (!reply.ok) {
          setError(failureMessage(reply.code));
          return;
        }
        images = reply.images.map(
          (bytes) => new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
        );
      }
      request.controller.signal.throwIfAborted();
      setIndex(0);
      const edit = { tool, images, ids: images.map(() => crypto.randomUUID()), sourceId: workingSource ? workingId : sourceId };
      setSaved(false);
      setResult(edit);
      await persist(edit);
    } catch {
      if (!request.controller.signal.aborted) {
        setError(
          local
            ? '이 이미지의 픽셀 격자를 처리할 수 없습니다.'
            : failureMessage('NETWORK'),
        );
      }
    } finally {
      if (pending.current === request) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }

  function cancel() {
    const request = pending.current;
    if (!request || saving) return;
    pending.current = undefined;
    stopTransform(request);
    setBusy(false);
    setStatus(
      request.dispatched
        ? '응답 대기를 중단했습니다. 이미 전송한 요청은 Anlas가 차감될 수 있습니다.'
        : '변환을 중단했습니다.',
    );
  }

  function replaceInput(blob?: Blob) {
    setWorkingId(blob && saved ? result?.ids[index] : undefined);
    setWorkingSource(blob);
    setReady(false);
    setResult(undefined);
    setIndex(0);
  }

  return (
    <dialog
      ref={dialog}
      className="director-tools"
      aria-labelledby="director-title"
      data-testid="director-tools"
      onCancel={(e) => {
        e.preventDefault();
        if (reviewing) setReview(undefined);
        else if (!pending.current && !saving) onClose();
      }}
    >
      <header>
        <h2 id="director-title">이미지 편집 · 배경 제거·선화·채색 등</h2>
        <button type="button" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </header>
      {sceneName && <p>편집 결과를 저장할 씬 · {sceneName}</p>}
      {result && onSave && !saved && !busy && (
        <button type="button" onClick={() => persist(result)}>결과 목록에 다시 저장</button>
      )}
      <div className="director-compare">
        <figure>
          <figcaption>
            입력 이미지{' '}
            {preview && (
              <small>
                {preview.width} × {preview.height}
              </small>
            )}
          </figcaption>
          <div className="director-image">
            {preview && (
              <img
                ref={image}
                data-testid="director-input-image"
                src={preview.url}
                alt="변환할 이미지"
                onLoad={() => setReady(true)}
                onError={() => {
                  setReady(false);
                  setError('입력 PNG를 열 수 없습니다.');
                }}
              />
            )}
          </div>
          {workingSource && (
            <button
              type="button"
              disabled={busy}
              onClick={() => replaceInput()}
            >
              처음 이미지로 돌아가기
            </button>
          )}
        </figure>
        <figure>
          <figcaption>
            {result ? `${tools[result.tool]} 결과` : '변환 결과'}{' '}
            <small>
              {outputURL && outputSize?.url === outputURL
                ? outputSize.label
                : ''}
            </small>
          </figcaption>
          <div className="director-image">
            {outputURL ? (
              <img
                src={outputURL}
                className={
                  result?.tool === 'pixel-snap'
                    ? 'director-pixel-output'
                    : undefined
                }
                data-testid="director-output-image"
                alt="선택한 변환 결과"
                onLoad={(e) =>
                  setOutputSize({
                    url: outputURL,
                    label: `${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`,
                  })
                }
              />
            ) : (
              <span>변환한 이미지가 여기에 표시됩니다.</span>
            )}
          </div>
          {output && outputURL && result && outputFilename && (
            <div className="director-result-actions">
              {result.images.length > 1 && (
                <label htmlFor="director-result-select">
                  결과 선택{' '}
                  <select
                    id="director-result-select"
                    data-testid="director-result-select"
                    value={index}
                    disabled={busy}
                    onChange={(e) => setIndex(Number(e.target.value))}
                  >
                    {outputs.map((item, i) => (
                      <option key={item.url} value={i}>
                        결과 {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => replaceInput(output)}
              >
                이어서 변환
              </button>
              <button
                type="button"
                disabled={busy}
                data-testid="director-use"
                onClick={() =>
                  onUse(
                    new File([output], outputFilename, { type: 'image/png' }),
                  )
                }
              >
                작업실에서 사용
              </button>
              <a
                data-testid="director-export"
                href={outputURL}
                download={outputFilename}
              >
                PNG 저장
              </a>
            </div>
          )}
        </figure>
      </div>
      <fieldset disabled={busy} className="director-options">
        <legend>변환 도구</legend>
        <div className="director-choices">
          {(Object.keys(tools) as Tool[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={key === tool}
              onClick={() => {
                setTool(key);
                setStatus('');
                if (ready) setError('');
              }}
            >
              {tools[key]}
            </button>
          ))}
        </div>
        {local ? (
          <div className="director-fields">
            <label htmlFor="director-palette">
              팔레트{' '}
              <select
                id="director-palette"
                value={palette}
                onChange={(e) => setPalette(e.target.value as Palette)}
              >
                <option value="off">원래 색상</option>
                <option value="auto">자동</option>
                <option value="custom">직접 지정</option>
              </select>
            </label>
            {palette === 'custom' && (
              <label htmlFor="director-colors">
                색상 목록 (#RRGGBB, 최대 64개)
                <input
                  id="director-colors"
                  type="text"
                  maxLength={1024}
                  value={colors}
                  onChange={(e) => setColors(e.target.value)}
                  aria-invalid={!validPalette}
                />
              </label>
            )}
            <label htmlFor="director-refining">
              <input
                id="director-refining"
                type="checkbox"
                checked={avoidOverRefining}
                onChange={(e) => setAvoidOverRefining(e.target.checked)}
              />{' '}
              감지된 픽셀 크기 유지
            </label>
            <label htmlFor="director-upscale">
              <input
                id="director-upscale"
                type="checkbox"
                checked={upscale}
                onChange={(e) => setUpscale(e.target.checked)}
              />{' '}
              입력 크기에 맞춰 확대
            </label>
          </div>
        ) : (
          (tool === 'emotion' || tool === 'colorize') && (
            <div className="director-fields">
              {tool === 'emotion' && (
                <label htmlFor="director-emotion">
                  표정{' '}
                  <select
                    id="director-emotion"
                    value={emotion}
                    onChange={(e) => setEmotion(e.target.value)}
                  >
                    {DIRECTOR_EMOTIONS.map((key) => (
                      <option key={key} value={key}>
                        {key}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label htmlFor="director-defry">
                {tool === 'emotion' ? '표정 강도' : '과채도·노이즈 완화'}{' '}
                <select
                  id="director-defry"
                  value={defry}
                  onChange={(e) => setDefry(Number(e.target.value))}
                >
                  {[0, 1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {tool === 'emotion' ? emotionLevels[n] : n}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor="director-prompt">
                추가 프롬프트 (선택){' '}
                <input
                  id="director-prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  maxLength={DIRECTOR_PROMPT_LIMIT}
                />
              </label>
            </div>
          )
        )}
      </fieldset>
      <footer>
        {reviewing && preview ? (
          <section
            className="director-review"
            data-testid="director-review"
            aria-label="전송 전 확인"
          >
            <h3 tabIndex={-1} ref={reviewHeading}>
              전송 전 확인
            </h3>
            <p>
              <strong>{tools[tool]}</strong> · {inputName} · {preview.width} ×{' '}
              {preview.height}px · {(preview.width * preview.height / 1_000_000).toLocaleString('ko-KR', { maximumSignificantDigits: 4 })} MP
            </p>
            <p>{transmissionNotice(tool, offline)}</p>
          </section>
        ) : (
          <small>
            {busy && !local
              ? '전송 후 대기를 중단해도 Anlas가 차감될 수 있습니다.'
              : transmissionNotice(tool, offline)}
          </small>
        )}
        {reviewing && (
          <div className="director-actions">
            <button
              type="button"
              className="director-secondary"
              data-testid="director-review-back"
              onClick={() => setReview(undefined)}
            >
              돌아가기
            </button>
            <button
              type="button"
              data-testid="director-confirm-send"
              onClick={() => transform(true)}
            >
              NovelAI에 전송
            </button>
          </div>
        )}
        {busy && (
          <div className="director-actions">
            <span role="status">{saving ? '결과 목록에 저장 중…' : '변환 중…'}</span>
            <button
              type="button"
              className="director-secondary"
              data-testid="director-cancel"
              disabled={saving}
              onClick={cancel}
            >
              변환 중단
            </button>
          </div>
        )}
        {!reviewing && !busy && (
          <button
            type="button"
            data-testid="director-transform"
            disabled={
              !ready ||
              busy ||
              !!tooWide ||
              (local ? palette === 'custom' && !validPalette : offline)
            }
            onClick={() => transform()}
          >
            {needsReview ? '전송 전 확인' : '변환'}
          </button>
        )}
      </footer>
      {status && (
        <p role="status" data-testid="director-status">
          {status}
        </p>
      )}
      {(error || tooWide) && (
        <p role="alert">
          {error || '픽셀 스냅은 긴 변 8192px 이하의 이미지를 지원합니다.'}
        </p>
      )}
    </dialog>
  );
}
