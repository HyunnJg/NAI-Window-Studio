import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectImage } from '../../workspaceProject';

export type ResultCardRenderer = (
  image: ProjectImage,
  marked: boolean,
  choose: () => void,
) => ReactNode;

interface DialogProps {
  title: string;
  summary: string;
  opener: HTMLButtonElement;
  locked?: boolean;
  onClose: () => void;
  children: ReactNode;
}

function ResultDialog({
  title,
  summary,
  opener,
  locked,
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

export function ResultBatchPicker({
  images,
  renderCard,
  opener,
  onClose,
  restore,
  locked,
  onApply,
}: GalleryProps & {
  restore: boolean;
  locked: boolean;
  onApply: (ids: string[]) => Promise<string | undefined>;
}) {
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [submittedCount, setSubmittedCount] = useState(0);
  const [error, setError] = useState('');
  const ids = images
    .filter((image) => selection.has(image.id))
    .map((image) => image.id);
  const busy = locked || submittedCount > 0;
  async function apply() {
    if (busy || !ids.length) return;
    setSubmittedCount(ids.length);
    setError('');
    try {
      const failure = await onApply(ids);
      if (failure) setError(failure);
      else onClose();
    } catch {
      setError('처리하지 못했습니다. 다시 시도하세요.');
    } finally {
      setSubmittedCount(0);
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
      <div className="result-list-actions">
        <button
          type="button"
          disabled={busy || !images.length}
          onClick={() =>
            setSelection(
              ids.length === images.length
                ? new Set()
                : new Set(images.map((i) => i.id)),
            )
          }
        >
          {ids.length === images.length ? '선택 해제' : '전체 선택'}
        </button>
        <button
          type="button"
          data-testid="apply-result-batch"
          disabled={busy || !ids.length}
          onClick={apply}
        >
          {ids.length}장 {restore ? '복원' : '휴지통으로 이동'}
        </button>
      </div>
      <div role="status">
        {submittedCount > 0 && (restore
          ? `원본 PNG를 확인하고 ${submittedCount}장을 복원하는 중…`
          : `${submittedCount}장을 휴지통으로 옮기는 중…`)}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="image-picker-grid">
        {images.map((image) =>
          renderCard(image, selection.has(image.id), () => {
            if (busy) return;
            setSelection((previous) => {
              const next = new Set(previous);
              if (next.has(image.id)) next.delete(image.id);
              else next.add(image.id);
              return next;
            });
          }),
        )}
      </div>
    </ResultDialog>
  );
}

interface Props extends GalleryProps {
  picks: Set<string>;
  onPick: (image: ProjectImage) => void;
  error: string;
  onRetry: () => void;
}

export default function WorkspaceImagePicker({
  images,
  picks,
  opener,
  renderCard,
  onPick,
  onClose,
  error,
  onRetry,
}: Props) {
  // null is the multi-pick grid. An array holds the two comparison candidates in click order.
  const [comparison, setComparison] = useState<string[] | null>(null);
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
      summary={`선별 ${images.filter((image) => picks.has(image.id)).length} / ${images.length}장`}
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
          onClick={() => setComparison([])}
        >
          {paired ? '다른 두 컷 고르기' : '두 컷 비교'}
        </button>
      </nav>
      <p>
        {candidates && !paired
          ? `비교할 컷 두 장을 고르세요 (${candidates.length}/2).`
          : paired
            ? '컷을 눌러 선별하고, 다시 눌러 해제하세요. 두 컷 모두 선별할 수 있습니다.'
            : '남길 컷을 누르세요. 다시 누르면 선별이 해제됩니다.'}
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
            choosing ? candidates.includes(image.id) : picks.has(image.id),
            () => {
              if (!choosing) onPick(image);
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
