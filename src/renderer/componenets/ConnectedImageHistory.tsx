import { tx } from '../../interfaceLanguage';
/* eslint react/require-default-props: ["error", {"functions": "defaultArguments"}] */
/* eslint no-void: off -- Local image loading effects handle fixed UI failures. */
import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import QuickDelete from './QuickDelete';
import { ResultNameRule, useNameRule } from './ResultNameRule';
import type { ResultNameSource } from '../../resultNaming';
import type { GenerationClient } from '../../workspaceGeneration';
import { projectErrorMessage } from '../projects/projectController';
import { resultLabel, type ProjectClient, type ProjectImage } from '../../workspaceProject';
import type { ResultExportOptions } from '../../workspaceProject';
import ResultZipDialog from './ResultZipDialog';
import type { PromptPreset } from '../../promptLibrary';
import type { SceneRecipe } from '../generation/sceneRecipe';
import type { RecipeSource } from './RecipeSourceSummary';
import GameAssetExportEditor from './GameAssetExportEditor';
import { createGameAssetSession } from '../generation/gameAssetSession';
import WorkspaceImagePicker from './WorkspaceImagePicker';
import type { PickerMode, ResultCardRenderer } from './WorkspaceImagePicker';
import ThumbnailQueue from '../generation/thumbnailQueue';
import { scenesWithoutPicks } from '../generation/generationPresentation';

interface ThumbnailProps {
  image: ProjectImage;
  number: number;
  selected: boolean;
  marked?: boolean;
  editingPicks: boolean;
  mode?: PickerMode;
  kept?: boolean;
  selectedURL: string;
  load: () => ReturnType<GenerationClient['image']>;
  queue: ThumbnailQueue;
  onSelect: (pointer: boolean) => void;
  actionLabel: string;
  disabled: boolean;
}
export function Thumbnail({
  image,
  number,
  selected,
  marked = undefined,
  editingPicks,
  mode = 'pick',
  kept = false,
  selectedURL,
  load,
  queue,
  onSelect,
  actionLabel,
  disabled,
}: ThumbnailProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setURL] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!button.current || typeof IntersectionObserver === 'undefined')
      return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      {
        root:
          button.current.closest('dialog') ??
          button.current.closest('.workspace-result-scroll'),
        rootMargin: '80px',
      },
    );
    observer.observe(button.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let objectURL = '';
    setURL('');
    setFailed(false);
    // The selected image is already read for the canvas; reuse that URL.
    if (visible && !selected) {
      void queue
        .read(load, controller.signal)
        .then((reply) => {
          if (controller.signal.aborted) return undefined;
          if (!reply.ok) {
            setFailed(true);
            return undefined;
          }
          objectURL = URL.createObjectURL(
            new Blob([Uint8Array.from(reply.value)], { type: 'image/png' }),
          );
          setURL(objectURL);
          return undefined;
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true);
        });
    }
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [visible, selected, load, queue]);
  const source = selected ? selectedURL : url;
  return (
    <button
      ref={button}
      type="button"
      className="connected-thumbnail"
      aria-pressed={editingPicks ? marked : selected}
      data-image-id={image.id}
      data-restore-result={actionLabel ? image.id : undefined}
      disabled={disabled}
      onClick={(e) => onSelect(e.detail > 0)}
    >
      {(editingPicks || marked) && (
        <span
          className="gallery-mark"
          data-picked={!!marked}
          aria-label={marked ? {
            pick: tx('선별됨'), batch: tx('정리 대상'), compare: tx('비교 대상'), restore: tx('복원 대상'),
          }[mode] : undefined}
        >
          {marked ? (mode === 'batch' ? '−' : mode === 'compare' ? '◆' : '✓') : ''}
        </span>
      )}
      {kept && <span className="picker-kept">{tx('✓ 선별')}</span>}
      <span className="connected-thumbnail-preview">
        {source && !failed ? (
          <img
            src={source}
            alt={tx('결과 {0} 미리보기', number)}
            onError={() => setFailed(true)}
          />
        ) : (
          <span>{failed ? tx('미리보기를 읽지 못했습니다') : tx('원본 PNG')}</span>
        )}
      </span>
      <span className="connected-thumbnail-caption">
        <strong>{tx('결과 {0}', number)}{actionLabel && ` · ${actionLabel}`}
        </strong>
        <span>
          {resultLabel(image)}
        </span>
      </span>
    </button>
  );
}
interface Props {
  exportNameSource?: ResultNameSource;
  trashButton?: ReactNode;
  onRemove?: (ids: string[]) => Promise<string | undefined>;
  onBatch?: (ids: string[]) => Promise<string | undefined>;
  batchLocked?: boolean;
  onConvertPicks?: (ids: string[]) => void;
  recipeBase?: RecipeSource;
  presets?: PromptPreset[];
  onDraft?: (draft: SceneRecipe) => void;
  client: GenerationClient;
  canvasHost?: HTMLDivElement | null;
  reviewControls?: RefObject<HTMLDivElement>;
  canvasReady?: boolean;
  projectId: string | undefined;
  images: ProjectImage[];
  selected: string;
  selectedURL: string;
  onSelect: (id: string) => void;
  projects?: Pick<
    ProjectClient,
    'exportResults' | 'resultPicks' | 'setResultPicks'
  >;
  revision?: string;
  scenes?: { id: string; name: string }[];
  currentSceneId?: string;
  queueSceneIds?: string[];
  onPrepareMissing?: (ids: string[]) => void;
  picksVersion?: number;
  actionLabel?: string;
  disabled?: boolean;
}
export default function ConnectedImageHistory({
  exportNameSource,
  trashButton,
  onRemove = undefined,
  onConvertPicks = undefined,
  onBatch = undefined,
  batchLocked = false,
  recipeBase = undefined,
  presets = [],
  onDraft = undefined,
  client,
  projectId,
  images,
  selected,
  selectedURL,
  onSelect,
  canvasHost = null,
  reviewControls,
  canvasReady = false,
  projects = undefined,
  revision = undefined,
  scenes = [],
  currentSceneId = '',
  queueSceneIds = [],
  onPrepareMissing = undefined,
  picksVersion = 0,
  actionLabel = '',
  disabled = false,
}: Props) {
  // This component owns its project scope even if a caller does not key/remount it.
  const scope = useMemo(
    () => ({
      client,
      projectId,
      assetSession: createGameAssetSession(),
      queue: new ThumbnailQueue(),
      loaders: new Map<string, () => ReturnType<GenerationClient['image']>>(),
    }),
    [client, projectId],
  );
  const { queue, loaders } = scope;
  const readAssetPreview = useCallback(
    (id: string, signal: AbortSignal) =>
      scope.queue.read(() => scope.client.image(scope.projectId!, id), signal),
    [scope],
  );
  const [zipOpen, setZipOpen] = useState(false);
  const zipOpener = useRef<HTMLButtonElement>();
  const [selecting, setSelecting] = useState(false);
  const [picker, setPicker] = useState<{
    scope: typeof scope; kind: 'pick' | 'batch'; opener: HTMLButtonElement;
  }>();
  const [scene, setScene] = useState('');
  const [onlyPicked, setOnlyPicked] = useState(false);
  const pickerScroll = useRef(0);
  useEffect(() => { pickerScroll.current = 0; }, [scope, scene, selecting, onlyPicked]);
  const [picks, setPicks] = useState<Set<string>>();
  const [pickError, setPickError] = useState('');
  const [reload, setReload] = useState(0);
  const [writing, setWriting] = useState(false);
  const writingScope = useRef<typeof scope>();
  const [saving, setSaving] = useState(false);
  const savePending = useRef(false);
  const [assetDraft, setAssetDraft] = useState<{
    scope: typeof scope;
    selection: string;
    images: ProjectImage[];
    scenes: { id: string; name: string }[];
    numbers: number[];
  }>();
  const [exportError, setExportError] = useState('');
  useEffect(() => {
    if (zipOpen || saving || !zipOpener.current) return;
    if (!assetDraft && zipOpener.current.isConnected)
      zipOpener.current.focus({ preventScroll: true });
    zipOpener.current = undefined;
  }, [zipOpen, saving, assetDraft]);
  useEffect(() => {
    writingScope.current = undefined;
    setWriting(false);
    setPicker(undefined);
    setZipOpen(false);
    setAssetDraft(undefined);
    setExportError('');
  }, [scope]);
  useEffect(() => {
    if (!projectId || !projects) return undefined;
    let alive = true;
    setPicks(undefined);
    setPickError('');
    void projects
      .resultPicks(projectId)
      .then((reply) => {
        if (!alive) return undefined;
        if (reply.ok) setPicks(new Set(reply.value));
        else setPickError(projectErrorMessage(reply.code));
        return undefined;
      })
      .catch(() => {
        if (alive) setPickError(tx('선별 목록을 읽지 못했습니다.'));
      });
    return () => {
      alive = false;
    };
  }, [projectId, projects, reload, picksVersion]);

  const sourceNames = new Map(
    images.flatMap((image) =>
      image.origin === 'v3-pick'
        ? [[image.sceneId, `V3 · ${image.sourceScene}`] as const]
        : [],
    ),
  );
  const sceneIds = [
    ...new Set([...queueSceneIds, ...images.map((image) => image.sceneId)]),
  ];
  const counts = new Map<string, { total: number; picked: number }>();
  images.forEach((image) => {
    const tally = counts.get(image.sceneId) ?? { total: 0, picked: 0 };
    tally.total += 1;
    if (picks?.has(image.id)) tally.picked += 1;
    counts.set(image.sceneId, tally);
  });
  const filterPicked = selecting && onlyPicked;
  const scoped =
    selecting && scene ? images.filter((i) => i.sceneId === scene) : images;
  const visible = scoped.filter((image) => !filterPicked || picks?.has(image.id)).reverse();
  const position = visible.findIndex((image) => image.id === selected);
  const pickedImages = scoped.filter((i) => picks?.has(i.id));
  const ids = pickedImages.map((i) => i.id);
  const assetSelection = JSON.stringify([selecting, scene, onlyPicked, ids]);
  const assetStale =
    assetDraft?.scope !== scope ||
    assetDraft.selection !== assetSelection ||
    !picks ||
    !!pickError;
  const pngIds = images.filter((i) => i.id === selected).map((i) => i.id);
  const sceneId = currentSceneId || images.find((i) => i.id === selected)?.sceneId;
  const count = images.filter((i) => picks?.has(i.id)).length;
  const missing = picks
    ? scenesWithoutPicks(
        scene ? queueSceneIds.filter((id) => id === scene) : queueSceneIds,
        images,
        picks,
      )
    : [];
  const changePicks = async (changed: string[], picked: boolean) => {
    if (
      !projectId ||
      !revision ||
      !projects ||
      !picks ||
      writingScope.current ||
      !changed.length
    )
      return;
    writingScope.current = scope;
    setWriting(true);
    setPickError('');
    try {
      const reply = await projects.setResultPicks(
        projectId,
        revision,
        changed,
        picked,
      );
      if (writingScope.current !== scope) return;
      if (reply.ok) setPicks(new Set(reply.value));
      else setPickError(projectErrorMessage(reply.code));
    } catch {
      if (writingScope.current === scope) setPickError(tx('선별 목록을 저장하지 못했습니다.'));
    } finally {
      if (writingScope.current === scope) {
        writingScope.current = undefined;
        setWriting(false);
      }
    }
  };
  const [rule, setRule, names] = useNameRule(exportNameSource);
  const openZip = (opener: HTMLButtonElement) => {
    zipOpener.current = opener;
    setExportError('');
    setZipOpen(true);
  };
  const openAssets = () => {
    setZipOpen(false);
    setExportError('');
    setAssetDraft({
      scope, selection: assetSelection, images: pickedImages, scenes,
      numbers: pickedImages.map((image) => images.indexOf(image) + 1),
    });
  };
  const save = async (saveIds: string[], options?: ResultExportOptions) => {
    if (
      !projects ||
      !projectId ||
      savePending.current ||
      writing ||
      !saveIds.length ||
      (options?.format === 'game-assets' && assetStale)
    )
      return;
    savePending.current = true;
    setSaving(true);
    setExportError('');
    try {
      const reply = options
        ? await projects.exportResults(projectId, saveIds, options)
        : await projects.exportResults(projectId, saveIds);
      if (!reply.ok) {
        const errors = {
          PROJECT_BUSY: tx('다른 저장이 끝나면 다시 시도해 주세요.'),
          PROJECT_NOT_FOUND: tx('프로젝트 또는 선택한 결과를 찾을 수 없습니다.'),
          PROJECT_INPUT: tx('앱 데이터 폴더 밖에 해당 확장자로 저장해 주세요.'),
          PROJECT_IO: tx('파일을 저장하지 못했습니다. 저장 위치를 확인해 주세요.'),
          PROJECT_CORRUPT: tx('선택한 원본 이미지를 읽을 수 없습니다.'),
        };
        setExportError(
          errors[reply.code as keyof typeof errors] ??
            projectErrorMessage(reply.code),
        );
      } else if (options?.format === 'zip' && reply.value) {
        setZipOpen(false);
      } else if (options?.format === 'game-assets' && reply.value) {
        setAssetDraft((current) =>
          current === assetDraft ? undefined : current,
        );
      }
    } catch {
      setExportError(tx('결과 파일을 저장하지 못했습니다.'));
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  };
  const getLoader = (id: string) => {
    let loader = loaders.get(id);
    if (!loader) {
      loader = () => scope.client.image(scope.projectId!, id);
      loaders.set(id, loader);
    }
    return loader;
  };
  const renderDialogCard: ResultCardRenderer = (image, marked, choose, frozen, mode) => (
    <Thumbnail key={image.id} image={image} number={images.indexOf(image) + 1}
      selected={selected === image.id && !!selectedURL} selectedURL={selectedURL}
      load={getLoader(image.id)} queue={queue} marked={marked} editingPicks
      mode={mode} kept={(mode === 'batch' || mode === 'compare') && !pickError && picks?.has(image.id)}
      onSelect={choose} actionLabel="" disabled={!!frozen || disabled || saving || writing} />
  );
  const showPickControls =
    images.length > 0 || (projectId && queueSceneIds.length > 0);
  const canPick =
    position >= 0 &&
    canvasReady &&
    !!picks &&
    !writing &&
    !saving &&
    !pickError;
  const move = (offset: number) => {
    const image = visible[position + offset];
    if (image) {
      reviewControls?.current?.focus({ preventScroll: true });
      onSelect(image.id);
    }
  };
  const toggleCurrent = () => {
    if (!selected || !canPick) return;
    reviewControls?.current?.focus({ preventScroll: true });
    onSelect(selected);
    void changePicks([selected], !picks?.has(selected));
  };
  return (
    <>
      {canvasHost &&
        projects &&
        selected &&
        createPortal(
          <div
            className="canvas-review-controls"
            ref={reviewControls}
            tabIndex={0}
            role="group"
            aria-label={tx('큰 화면 컷 선별')}
            onKeyDown={(e) => {
              if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
              if (e.code === 'KeyP' || e.key.toLowerCase() === 'p') {
                if (!e.repeat) toggleCurrent();
              } else if (e.nativeEvent.isComposing) return;
              else if (e.key === 'ArrowLeft') move(-1);
              else if (e.key === 'ArrowRight') move(1);
              else return;
              e.preventDefault();
            }}
          >
            <button
              type="button"
              disabled={position <= 0}
              aria-keyshortcuts="ArrowLeft"
              onClick={() => move(-1)}
            >{tx('이전 컷')}</button>
            {position >= 0 ? (
              <span>
                {position + 1} / {visible.length}
              </span>
            ) : selecting && (scene || filterPicked) ? <span>{tx('필터 밖 컷')}</span> : null}
            <button
              type="button"
              disabled={position + 1 >= visible.length}
              aria-keyshortcuts="ArrowRight"
              onClick={() => move(1)}
            >
              {position < 0 ? tx('목록 첫 컷 보기') : tx('다음 컷')}
            </button>
            <button
              type="button"
              aria-pressed={!!picks?.has(selected)}
              aria-keyshortcuts="P"
              disabled={!canPick}
              onClick={toggleCurrent}
            >
              {picks?.has(selected) ? tx('현재 컷 선별 해제') : tx('현재 컷 선별')}
            </button>
            <small>{tx('← → 이동 · P 선별')}</small>
            {pickError && (
              <small role="alert">
                {pickError}{' '}
                <button type="button" onClick={() => setReload((n) => n + 1)}>{tx('선별 다시 읽기')}</button>
              </small>
            )}
          </div>,
          canvasHost,
        )}
      <div className="gallery-export gallery-primary-actions" role="group" aria-label={tx('결과 목록 작업')}>
        {projects && showPickControls && (
          <>
            <button type="button" data-testid="image-picker-open"
              disabled={disabled || !picks || !visible.length || saving || writing}
              onClick={e => setPicker({ scope, kind: 'pick', opener: e.currentTarget })}>{tx('이미지 선별기')}</button>
            <button
              type="button"
              disabled={saving || writing || !picks}
              aria-pressed={selecting}
              onClick={() => {
                setSelecting(!selecting);
                setExportError('');
              }}
            >
              {selecting ? tx('선별 종료') : tx('목록에서 선별{0}', count ? ` (${count})` : '')}
            </button>
            <button
              type="button"
              data-testid="gallery-save"
              title={tx('현재 미리보기 한 장을 PNG로 저장')}
              disabled={saving || writing || !pngIds.length}
              onClick={() => save(pngIds, rule === 'default' ? undefined : { format: 'named', rule })}
            >
              {saving && !zipOpen && !assetDraft ? tx('저장 중…') : tx('PNG 저장')}
            </button>
            <button
              type="button"
              data-testid="gallery-zip"
              aria-haspopup="dialog"
              disabled={saving || writing || !projectId || !images.length || (!picks && !pickError)}
              onClick={event => openZip(event.currentTarget)}
            >
              {selecting && ids.length && !pickError ? tx('ZIP 저장 · 선별 {0}장', ids.length) : tx('ZIP 저장')}
            </button>
          </>
        )}
        {onBatch && images.length > 0 && (
          <button type="button" data-testid="open-result-batch" disabled={batchLocked || saving || writing || !visible.length}
            onClick={e => setPicker({ scope, kind: 'batch', opener: e.currentTarget })}>
            {actionLabel ? tx('여러 컷 복원') : tx('여러 컷 정리')}
          </button>
        )}
        {trashButton}
      </div>
      {projects && showPickControls && (
        <div className="gallery-export" role="group" aria-label={tx('선별 및 내보내기 옵션')}>
          {pngIds.length > 0 && <details><summary>{tx('저장 파일명')}</summary>
            <ResultNameRule rule={rule} onChange={setRule} />
            {names && <ul>{pngIds.map(id => <li key={id}>{names.get(id)}</li>)}</ul>}
          </details>}
          {selecting && (
            <>
              {sceneIds.length || scene ? (
                <select
                  aria-label={tx('선별할 씬')}
                  value={scene}
                  disabled={writing || saving}
                  onChange={(event) => setScene(event.target.value)}
                >
                  <option value="">{tx('전체 씬')}</option>
                  {[...new Set([...sceneIds, ...(scene ? [scene] : [])])].map(
                    (id) => (
                      <option key={id} value={id}>
                        {scenes.find((item) => item.id === id)?.name ??
                          sourceNames.get(id) ??
                          tx('이전 씬 ({0})', id)}
                        {tx(' · 생성 {0}장 · 선별 {1}장', counts.get(id)?.total ?? 0, counts.get(id)?.picked ?? 0)}
                      </option>
                    ),
                  )}
                </select>
              ) : null}
              <label htmlFor="gallery-only-picked">
                <input
                  id="gallery-only-picked"
                  type="checkbox"
                  checked={onlyPicked}
                  onChange={(event) => setOnlyPicked(event.target.checked)}
                />{tx('선별만 보기')}</label>
              <button
                type="button"
                disabled={
                  onlyPicked ||
                  !scoped.length ||
                  saving ||
                  writing ||
                  !picks ||
                  !!pickError
                }
                onClick={() =>
                  void changePicks(
                    scoped.map((i) => i.id),
                    ids.length !== scoped.length,
                  )
                }
              >
                {ids.length > 0 && ids.length === scoped.length
                  ? tx('모두 해제')
                  : tx('모두 선별')}
              </button>
              <button
                type="button"
                data-testid="prepare-unpicked"
                disabled={
                  !onPrepareMissing ||
                  !missing.length ||
                  writing ||
                  saving ||
                  !!pickError
                }
                onClick={() => onPrepareMissing?.(missing)}
              >
                {queueSceneIds.length
                  ? tx('예약 대상 중 선별 없는 씬 {0}개 다시 담기', missing.length)
                  : tx('반복 생성에서 예약할 씬을 선택하세요')}
              </button>
            </>
          )}
          {onConvertPicks && (selecting || ids.length > 0) && (
            <button
              type="button"
              data-testid="gallery-convert-picks"
              disabled={!projectId || !ids.length || writing || saving || !!pickError}
              onClick={() => onConvertPicks(ids)}
            >{tx('선별 컷 내보내기… ({0}장)', ids.length)}</button>
          )}
          {selecting && (
            <button
              type="button"
              data-testid="gallery-game-assets"
              disabled={
                !projectId ||
                !picks ||
                !ids.length ||
                saving ||
                writing ||
                !!pickError
              }
              onClick={openAssets}
            >{tx('게임 자산 ZIP')}</button>
          )}
          {pickError && (
            <small role="alert">
              {pickError}{' '}
              <button type="button" onClick={() => setReload((n) => n + 1)}>{tx('선별 다시 읽기')}</button>
            </small>
          )}
          {exportError && !assetDraft && !zipOpen && (
            <small role="alert">{exportError}</small>
          )}
        </div>
      )}
      {zipOpen && (
        <ResultZipDialog
          ranges={{
            picked: pickError ? [] : ids,
            filtered: selecting && scene && !filterPicked ? scoped.map(i => i.id) : [],
            all: images.map((i) => i.id),
            scene: images.filter((i) => i.sceneId === sceneId).map((i) => i.id),
          }}
          sceneLabel={scenes.find((item) => item.id === sceneId)?.name ?? sourceNames.get(sceneId ?? '') ?? ''}
          filtered={!!(selecting && scene)}
          onlyPicked={filterPicked}
          rule={rule}
          setRule={setRule}
          names={names}
          busy={saving || writing}
          picksUnavailable={!!pickError}
          error={exportError}
          onClose={() => {
            setZipOpen(false);
            setExportError('');
          }}
          onAssets={openAssets}
          onSave={(targets) => save(targets, { format: 'zip', rule })}
        />
      )}
      {assetDraft && assetDraft.scope === scope && (
        <GameAssetExportEditor
          session={scope.assetSession}
          recipeBase={recipeBase}
          presets={presets}
          onDraft={onDraft}
          images={assetDraft.images}
          selected={selected}
          selectedURL={canvasReady ? selectedURL : ''}
          readPreview={readAssetPreview}
          scenes={assetDraft.scenes}
          numbers={assetDraft.numbers}
          stale={assetStale}
          busy={saving || writing}
          error={exportError}
          onClose={() => {
            setAssetDraft(undefined);
            setExportError('');
          }}
          onSave={(rows, expectedEmotions) => save(ids, {
            format: 'game-assets',
            rows,
            ...(expectedEmotions.length ? { expectedEmotions } : {}),
          })}
        />
      )}
      {picker?.scope === scope && projectId && (
        <WorkspaceImagePicker
          images={visible} savedScroll={pickerScroll} initialMode={picker.kind} restore={!!actionLabel}
          opener={picker.opener} renderCard={renderDialogCard}
          original={image => ({
            id:image.id, number:images.indexOf(image) + 1,
            load:() => client.image(projectId,image.id,revision),
          })}
          onClose={() => setPicker(undefined)}
          revision={revision} picks={pickError ? undefined : picks}
          error={pickError} onRetry={() => setReload(n => n + 1)}
          onPick={projects ? changePicks : undefined}
          onZip={projects ? openZip : undefined}
          disabled={disabled || saving || writing}
          locked={batchLocked || saving || writing}
          onApply={onBatch} onRemove={onRemove}
        />
      )}
      <div className="connected-history" aria-label={tx('저장된 결과 목록')}>
        {!images.length && (
          <p className="connected-history-empty">{tx('아직 이미지가 없습니다.')}</p>
        )}
        {filterPicked && !ids.length && (
          <p className="connected-history-empty">{tx('선별한 결과가 없습니다.')}</p>
        )}
        {projectId &&
          visible.map((image) => {
            const number = images.indexOf(image) + 1;
            return (
              <div className="result-card" key={projectId + ':' + image.id}>
                <Thumbnail
                  image={image}
                  number={number}
                  selected={selected === image.id}
                  selectedURL={selectedURL}
                  load={getLoader(image.id)}
                  queue={queue}
                  marked={picks?.has(image.id)}
                  editingPicks={selecting}
                  onSelect={(pointer) => {
                    if (selecting) {
                      void changePicks([image.id], !picks?.has(image.id));
                    } else {
                      onSelect(image.id);
                      if (pointer)
                        reviewControls?.current?.focus({ preventScroll: true });
                    }
                  }}
                  actionLabel={actionLabel}
                  disabled={
                    disabled ||
                    saving ||
                    (selecting && (writing || !picks || !!pickError))
                  }
                />
                {onRemove && <QuickDelete name={tx('결과 ') + number}
                  disabled={disabled || batchLocked || writing || saving}
                  onDelete={async () => setExportError((await onRemove([image.id])) ?? '')} />}
              </div>
            );
          })}
      </div>
    </>
  );
}
