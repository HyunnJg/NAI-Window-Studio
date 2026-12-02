import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectImage } from '../../workspaceProject';

interface Props {
  images: ProjectImage[];
  picks: Set<string>;
  renderCard: (
    image: ProjectImage,
    marked: boolean,
    choose: () => void,
  ) => ReactNode;
  onPick: (image: ProjectImage) => void;
  onClose: () => void;
  error: string;
  onRetry: () => void;
}

export default function WorkspaceImagePicker({
  images,
  picks,
  renderCard,
  onPick,
  onClose,
  error,
  onRetry,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  // null is the multi-pick grid. An array holds the two comparison candidates in click order.
  const [comparison, setComparison] = useState<string[] | null>(null);
  const candidates = comparison?.filter((id) =>
    images.some((image) => image.id === id),
  );
  const paired = candidates?.length === 2;
  const shown = paired
    ? candidates.map((id) => images.find((image) => image.id === id)!)
    : images;
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="workspace-image-picker"
      aria-label="이미지 선별기"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <strong>이미지 선별기</strong>
        <span>
          선별 {images.filter((image) => picks.has(image.id)).length} /{' '}
          {images.length}장
        </span>
        <button type="button" onClick={onClose}>
          닫기
        </button>
      </header>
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
            ? '각 컷을 누르면 그 컷의 선별만 바뀝니다. 두 장 모두 남길 수 있습니다.'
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
      <div className={paired ? 'image-picker-pair' : 'image-picker-grid'}>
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
    </dialog>
  );
}
