import { useEffect, useRef, useState } from 'react';
import type { KeyboardEventHandler, ReactNode } from 'react';
import type { ProjectImage } from '../../workspaceProject';
import { usePickerSelection } from './usePickerSelection';

export type ResultCardRenderer = (
  image: ProjectImage,
  marked: boolean,
  choose: () => void,
  disabled?: boolean,
) => ReactNode;

interface DialogProps {
  title: string;
  summary: string;
  opener: HTMLButtonElement;
  locked?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
  onClose: () => void;
  children: ReactNode;
}

function ResultDialog({
  title,
  summary,
  opener,
  locked,
  onKeyDown,
  onClose,
  children,
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const list = opener.closest(
      '.workspace-result-scroll, .result-trash-history',
    );
    const scroll = list?.scrollTop;
    element?.showModal();
    return () => {
      element?.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
      if (list && scroll !== undefined) list.scrollTop = scroll;
    };
  }, [opener]);
  return (
    <dialog
      ref={dialog}
      className="workspace-image-picker"
      aria-label={title}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        if (!locked) onClose();
      }}
    >
      <header>
        <strong>{title}</strong>
        <span>{summary}</span>
        <button type="button" disabled={locked} onClick={onClose}>
          닫기
        </button>
      </header>
      {children}
    </dialog>
  );
}

interface GalleryProps {
  images: ProjectImage[];
  renderCard: ResultCardRenderer;
  opener: HTMLButtonElement;
  onClose: () => void;
}

type BatchAction = (ids: string[]) => Promise<string | undefined>;

export function ResultBatchPicker({
  images,
  renderCard,
  opener,
  onClose,
  restore,
  locked,
  onApply,
  onRemove,
  picks,
  revision,
}: GalleryProps & {
  restore: boolean;
  locked: boolean;
  onApply: BatchAction;
  onRemove?: BatchAction;
  picks?: Set<string>;
  revision?: string;
}) {
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [pending, setPending] = useState('');
  const [error, setError] = useState<{ message: string; retry: string }>();
  const [confirmation, setConfirmation] = useState<string>();
  const visible = images.map(image => image.id);
  const ids = visible.filter(id => selection.has(id));
  const picked = ids.filter(id => picks?.has(id));
  const unpicked = picks && visible.filter(id => !picks.has(id));
  const busy = locked || !!pending;
  const canRemove = !restore && !!onRemove && !!picks && ids.length > 0;
  // A changed project, filter or pick invalidates the previous review, even at the same count.
  const scope = JSON.stringify([revision, visible, ids, picked]);
  const confirming = !!canRemove && confirmation === scope;
  useEffect(() => {
    if (!confirming) setConfirmation(undefined);
  }, [confirming]);

  function select(next: string[]) {
    setSelection(new Set(next));
    setError(undefined);
  }

  async function apply(remove: boolean) {
    if (busy || !ids.length || (remove && !confirming)) return;
    const action = remove ? onRemove : onApply;
    if (!action) return;
    setConfirmation(undefined);
    setError(undefined);
    const retry = remove ? '선택 영구 삭제' : restore ? '복원' : '휴지통으로 이동';
    setPending(remove
      ? `${ids.length}장을 영구 삭제하는 중…`
      : restore
        ? `원본 PNG를 확인하고 ${ids.length}장을 복원하는 중…`
        : `${ids.length}장을 휴지통으로 옮기는 중…`);
    try {
      const failure = await action(ids);
      if (failure) setError({ message: failure, retry });
      else onClose();
    } catch {
      setError({ message: '처리하지 못했습니다.', retry });
    } finally {
      setPending('');
    }
  }

  return (
    <ResultDialog
      title={restore ? '휴지통에서 여러 컷 복원' : '여러 컷 정리'}
      summary={`${ids.length} / ${images.length}장 선택`}
      opener={opener}
      locked={busy}
      onClose={onClose}
    >
      {confirming ? (
        <div key="confirm-removal" className="result-list-actions batch-remove-confirm">
          <p role="alert">
            선택한 {ids.length}장({picked.length
              ? <strong>선별 {picked.length}장 포함</strong>
              : '선별 0장'})을 영구 삭제할까요?
            <br />휴지통을 거치지 않습니다. 프로젝트 이력과 원본 파일은 남습니다.
          </p>
          <button type="button" data-testid="batch-remove-cancel" autoFocus
            onClick={() => setConfirmation(undefined)}>취소</button>
          <button type="button" data-testid="batch-remove-confirm" className="batch-remove-submit" disabled={busy}
            onClick={() => apply(true)}>{ids.length}장 영구 삭제</button>
        </div>
      ) : (
        <div className="result-list-actions">
          <button type="button" disabled={busy || !visible.length}
            onClick={() => select(ids.length === visible.length ? [] : visible)}>
            {ids.length === visible.length ? '선택 해제' : '전체 선택'}
          </button>
          <button type="button" data-testid="batch-invert" disabled={busy || !visible.length}
            onClick={() => select(visible.filter(id => !selection.has(id)))}>
            선택 반전
          </button>
          {!restore && (
            <button type="button" data-testid="batch-unpicked" disabled={busy || !unpicked?.length}
              onClick={() => unpicked && select(unpicked)}>
              미선별 컷 선택{unpicked && ` (${unpicked.length}장)`}
            </button>
          )}
          <button type="button" data-testid="apply-result-batch" disabled={busy || !ids.length}
            onClick={() => apply(false)}>
            {ids.length}장 {restore ? '복원' : '휴지통으로 이동'}
          </button>
          {!restore && onRemove && (
            <button type="button" data-testid="batch-remove" className="batch-remove"
              disabled={busy || !canRemove}
              onClick={() => { setError(undefined); setConfirmation(scope); }}>
              선택 영구 삭제
            </button>
          )}
        </div>
      )}
      <div role="status">{pending}</div>
      {!restore && !picks && <p>선별 정보를 확인할 수 없어 미선별 컷 선택과 영구 삭제가 잠겼습니다.</p>}
      {error && <p role="alert">
        {error.message} 남은 대상 {ids.length}장
        {ids.length > 0 && !busy && (error.retry !== '선택 영구 삭제' || canRemove) &&
          ` · ‘${error.retry}’ 버튼으로 다시 시도하세요.`}
      </p>}
      <div className="image-picker-grid">
        {images.map(image =>
          renderCard(image, selection.has(image.id), () => {
            if (busy || confirming) return;
            setError(undefined);
            setSelection(previous => {
              const next = new Set(previous);
              if (next.has(image.id)) next.delete(image.id);
              else next.add(image.id);
              return next;
            });
          }, busy || confirming),
        )}
      </div>
    </ResultDialog>
  );
}

interface Props extends GalleryProps {
  picks: Set<string>;
  onPick: (ids: string[], picked: boolean) => void;
  disabled: boolean;
  error: string;
  onRetry: () => void;
}

export default function WorkspaceImagePicker({
  images,
  picks,
  opener,
  renderCard,
  onPick,
  disabled,
  onClose,
  error,
  onRetry,
}: Props) {
  // null is the multi-pick grid. An array holds the two comparison candidates in click order.
  const [comparison, setComparison] = useState<string[] | null>(null);
  const selection = usePickerSelection(
    images.map(image => image.id), picks, !comparison && !disabled && !error, onPick,
  );
  const candidates = comparison?.filter((id) =>
    images.some((image) => image.id === id),
  );
  const paired = candidates?.length === 2;
  const shown = paired
    ? candidates.map((id) => images.find((image) => image.id === id)!)
    : images;
  return (
    <ResultDialog
      title="이미지 선별기"
      summary={`선별 ${images.filter(image => selection.marked(image.id)).length} / ${images.length}장`}
      onKeyDown={selection.shortcut}
      opener={opener}
      onClose={onClose}
    >
      <nav aria-label="선별 방식">
        <button
          type="button"
          aria-pressed={!comparison}
          onClick={() => setComparison(null)}
        >
          여러 장 선별
        </button>
        <button
          type="button"
          aria-pressed={!!comparison}
          disabled={images.length < 2}
          onClick={() => { selection.resetAll(); setComparison([]); }}
        >
          {paired ? '다른 두 컷 고르기' : '두 컷 비교'}
        </button>
        {selection.undoAll && (
          <button type="button" data-testid="undo-pick-all" onClick={selection.undoAll}>
            전체 선별 되돌리기
          </button>
        )}
      </nav>
      <p>
        {candidates && !paired
          ? `비교할 컷 두 장을 고르세요 (${candidates.length}/2).`
          : paired
            ? '컷을 눌러 선별하고, 다시 눌러 해제하세요. 두 컷 모두 선별할 수 있습니다.'
            : <>드래그로 선별하거나 선별한 컷에서 시작해 해제하세요. 스크롤 후 Shift+클릭 또는 Shift+Enter로 범위를 이어갑니다.
              <br />Ctrl+A 표시된 컷 모두 선별 · Delete 현재 컷 선별만 해제(파일 유지) · Esc 드래그 취소 또는 닫기</>}
      </p>
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" onClick={onRetry}>
            선별 다시 읽기
          </button>
        </p>
      )}
      <div
        className={paired ? 'image-picker-pair' : 'image-picker-grid'}
        {...(!comparison && selection.grid)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          if (!(e.target instanceof HTMLButtonElement)) return;
          const cards = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-image-id]:enabled'));
          const index = cards.indexOf(e.target);
          if (index < 0) return;
          e.preventDefault();
          cards[index + (e.key === 'ArrowRight' ? 1 : -1)]?.focus();
        }}
      >
        {shown.map((image) => {
          const choosing = candidates && !paired;
          return renderCard(
            image,
            choosing ? candidates.includes(image.id) : selection.marked(image.id),
            () => {
              if (!comparison) selection.toggle(image.id);
              else if (!choosing) onPick([image.id], !picks.has(image.id));
              else
                setComparison(
                  candidates.includes(image.id)
                    ? candidates.filter((id) => id !== image.id)
                    : [...candidates, image.id],
                );
            },
          );
        })}
      </div>
    </ResultDialog>
  );
}
