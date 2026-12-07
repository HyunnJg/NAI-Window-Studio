import React, { useEffect, useRef, useState } from 'react';
import { convertedFilename, conversionDefaults, validConversion } from '../../imageConversion';
import type {
  ConversionFolder,
  ConversionOptions,
  ImageFormat,
} from '../../imageConversion';
import type { ProjectImage } from '../../workspaceProject';
import { PNG_IMPORT_LIMITS } from '../metadata/pngMetadata';
import ConversionPreview from './ConversionPreview';
import { ResultNameRule, useNameRule } from './ResultNameRule';
import { resultFilenames } from '../../resultNaming';
import ThumbnailQueue from '../generation/thumbnailQueue';
import './ImageConverter.css';

type Item = { id: string; name: string; file?: File; imageId?: string };
type Result = { saved: boolean; text: string };
interface Props {
  initialIds: string[];
  projectId?: string;
  images: ProjectImage[];
  scenes: readonly { id: string; name: string }[];
  selected: string;
  onBusyChange(busy: boolean): void;
  onClose(): void;
}

export default function ImageConverter({
  initialIds,
  projectId,
  images,
  scenes,
  selected,
  onBusyChange,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const stop = useRef(false);
  const active = useRef(false);
  function projectItem(image: ProjectImage): Item {
    const name =
      scenes.find((scene) => scene.id === image.sceneId)?.name || '결과';
    const stem = Array.from(name.replace(/[\\/]/g, '_'))
      .slice(0, 50)
      .join('');
    return {
      id: image.id,
      imageId: image.id,
      name:
        image.origin === 'v3-pick'
          ? image.filename
          : stem + '_' + (images.indexOf(image) + 1) + '.png',
    };
  }
  const [rule,setRule] = useNameRule();
  const names = React.useMemo(() => rule === 'default' ? undefined : resultFilenames(images, scenes, rule), [rule,images,scenes]);
  const exportName = (item: Item) => (item.imageId && names?.get(item.imageId)) || item.name;
  const [previewQueue] = useState(() => new ThumbnailQueue());
  const [items, setItems] = useState<Item[]>(() => {
    const ids = new Set(initialIds);
    return images.filter((image) => ids.has(image.id)).map(projectItem);
  });
  const [options, setOptions] = useState<ConversionOptions>(conversionDefaults);
  const [folder, setFolder] = useState<ConversionFolder | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [loading, setLoading] = useState(false);
  const client = window.electron.imageConversion;
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      stop.current = true;
      node?.close();
    };
  }, []);

  function option<K extends keyof ConversionOptions>(
    key: K,
    value: ConversionOptions[K],
  ) {
    setOptions((previous) => ({ ...previous, [key]: value }));
  }
  function addFiles(files: FileList | null) {
    if (!files || active.current) return;
    const added = Array.from(files, (file) => ({
      id: crypto.randomUUID(),
      name: file.name,
      file,
    }));
    setItems((previous) => [...previous, ...added]);
    setMessage('');
  }
  function addImages(records: ProjectImage[]) {
    setItems((previous) => {
      const known = new Set(previous.map((item) => item.imageId));
      const added = records
        .filter((image) => !known.has(image.id))
        .map(projectItem);
      return [...previous, ...added];
    });
    setMessage(records.length ? '' : '선별한 결과가 없습니다.');
  }
  async function addPicks() {
    if (!projectId) return;
    setLoading(true);
    try {
      const reply = await window.electron.projects.resultPicks(projectId);
      if (!reply.ok) throw Error();
      const picked = new Set(reply.value);
      addImages(images.filter((image) => picked.has(image.id)));
    } catch {
      setMessage('선별 결과를 읽지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }
  async function chooseFolder() {
    setLoading(true);
    try {
      const reply = await client.folder();
      if (reply.ok) {
        if (reply.value) {
          setFolder(reply.value);
          setMessage('');
        }
      } else setMessage(reply.message);
    } catch {
      setMessage('저장 폴더를 열 수 없습니다.');
    } finally {
      setLoading(false);
    }
  }
  async function run() {
    if (!folder || active.current || !validConversion(options)) return;
    active.current = true;
    stop.current = false;
    setBusy(true);
    onBusyChange(true);
    setStopping(false);
    setResults({});
    setMessage('');
    let saved = 0;
    let done = 0;
    try {
      for (const item of items) {
        if (stop.current) break;
        let result: Result;
        try {
          if (item.file && item.file.size > PNG_IMPORT_LIMITS.bytes) {
            result = {
              saved: false,
              text: '입력은 장당 32 MiB까지 지원합니다.',
            };
          } else {
            const source = item.file
              ? {
                  name: item.name,
                  bytes: new Uint8Array(await item.file.arrayBuffer()),
                }
              : {
                  name: exportName(item),
                  projectId: projectId!,
                  imageId: item.imageId!,
                };
            const reply = await client.convert(folder.token, source, options);
            result = reply.ok
              ? { saved: true, text: reply.value }
              : { saved: false, text: reply.message };
          }
        } catch {
          result = { saved: false, text: '파일을 변환할 수 없습니다.' };
        }
        if (result.saved) saved++;
        done++;
        setResults((previous) => ({ ...previous, [item.id]: result }));
      }
      setMessage(
        '저장 ' +
          saved +
          '장 · 실패 ' +
          (done - saved) +
          '장' +
          (done < items.length
            ? ' · 중단으로 미처리 ' + (items.length - done) + '장'
            : ''),
      );
    } finally {
      active.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="image-converter"
      aria-labelledby="image-converter-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!active.current) onClose();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        addFiles(event.dataTransfer.files);
      }}
    >
      <header>
        <h2 id="image-converter-title">형식 변환</h2>
        <button type="button" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </header>
      <fieldset disabled={busy || loading}>
        <legend>변환할 이미지 ({items.length}장)</legend>
        <div className="ic-actions">
          <input
            ref={input}
            hidden
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              addFiles(event.currentTarget.files);
              event.currentTarget.value = '';
            }}
          />
          <button type="button" onClick={() => input.current?.click()}>
            파일 추가
          </button>
          <button
            type="button"
            disabled={!selected}
            onClick={() => addImages(images.filter((i) => i.id === selected))}
          >
            현재 결과 추가
          </button>
          <button type="button" disabled={!images.length} onClick={addPicks}>
            선별 결과 추가
          </button>
          <button
            type="button"
            disabled={!images.length}
            onClick={() => addImages(images)}
          >
            전체 결과 추가
          </button>
        </div>
        {items.some(item => item.imageId) && <ResultNameRule rule={rule} onChange={setRule} />}
        {items.length === 0 ? (
          <p>PNG, JPG, WebP 파일을 이 창에 끌어다 놓을 수 있습니다.</p>
        ) : (
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <ConversionPreview file={item.file} projectId={projectId} imageId={item.imageId} name={item.name} queue={previewQueue} />
                <span>
                  {item.name}
                  <small>예상 파일명 · {convertedFilename(exportName(item), options.format)}</small>
                  {results[item.id] && (
                    <small data-conversion-result>
                      {results[item.id].saved ? '저장됨 · ' : '실패 · '}
                      {results[item.id].text}
                    </small>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={item.name + ' 제외'}
                  onClick={() =>
                    setItems((previous) =>
                      previous.filter((i) => i.id !== item.id),
                    )
                  }
                >
                  제외
                </button>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>출력 설정</legend>
        <div className="ic-options">
          <label>
            형식
            <select
              value={options.format}
              onChange={(e) => option('format', e.target.value as ImageFormat)}
            >
              <option value="webp">WebP</option>
              <option value="jpg">JPG</option>
              <option value="png">PNG</option>
            </select>
          </label>
          {options.format === 'webp' && (
            <label>
              Method · {options.method}
              <input
                type="range"
                min="0"
                max="6"
                value={options.method}
                onChange={(e) => option('method', e.target.valueAsNumber)}
              />
            </label>
          )}
          {options.format !== 'png' &&
            !(options.format === 'webp' && options.lossless) && (
              <label>
                품질 · {options.quality}
                <input
                  type="range"
                  min="1"
                  max="100"
                  value={options.quality}
                  onChange={(e) => option('quality', e.target.valueAsNumber)}
                />
              </label>
            )}
          {options.format === 'png' && (
            <label>
              압축 수준 · {options.compression}
              <input
                type="range"
                min="0"
                max="9"
                value={options.compression}
                onChange={(e) => option('compression', e.target.valueAsNumber)}
              />
            </label>
          )}
        </div>
        {options.format === 'webp' && (
          <label>
            <input
              type="checkbox"
              checked={options.lossless}
              onChange={(e) => option('lossless', e.target.checked)}
            />{' '}
            무손실 압축
          </label>
        )}
        <p>
          {options.format === 'webp'
            ? 'Method를 높이면 압축에 더 많은 시간을 씁니다.'
            : options.format === 'jpg'
              ? '투명한 영역은 흰색으로 저장됩니다.'
              : 'PNG는 모든 압축 수준에서 무손실로 저장됩니다.'}
        </p>
        <div className="ic-options">
          {(['width', 'height'] as const).map((key, index) => (
            <label key={key}>
              최대 {index ? '높이' : '너비'} (px)
              <input
                type="number"
                min="1"
                max="16384"
                placeholder="원본"
                value={options[key] ?? ''}
                onChange={(e) =>
                  option(
                    key,
                    e.target.value === '' ? undefined : e.target.valueAsNumber,
                  )
                }
              />
            </label>
          ))}
        </div>
        <p>
          둘 다 비우면 원본 크기를 유지합니다. 한쪽만 입력해도 비율에 맞춰
          확대하거나 축소합니다.
        </p>
        <label>
          <input
            type="checkbox"
            checked={options.keepMetadata}
            onChange={(e) => option('keepMetadata', e.target.checked)}
          />{' '}
          파일 메타데이터 보존
        </label>
        <p>
          켜면 프롬프트·시드와 EXIF·ICC·XMP를 보존합니다. 끄면 NovelAI가 투명도
          채널에 넣은 생성 정보도 지웁니다.
        </p>
      </fieldset>
      <div className="ic-destination">
        <button type="button" disabled={busy || loading} onClick={chooseFolder}>
          저장 폴더 선택
        </button>
        <span>{folder?.path ?? '폴더를 선택해 주세요.'}</span>
      </div>
      <footer>
        <span role="status">
          {busy
            ? '처리 중 ' + Object.keys(results).length + ' / ' + items.length
            : message}
        </span>
        {busy ? (
          <button
            type="button"
            disabled={stopping}
            onClick={() => {
              stop.current = true;
              setStopping(true);
            }}
          >
            {stopping ? '현재 파일 완료 후 중단' : '중단'}
          </button>
        ) : (
          <button
            type="button"
            className="ic-submit"
            disabled={
              loading || !folder || !items.length || !validConversion(options)
            }
            onClick={run}
          >
            {items.length}장 변환
          </button>
        )}
      </footer>
    </dialog>
  );
}
