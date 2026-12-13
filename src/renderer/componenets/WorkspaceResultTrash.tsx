import { tx, interfaceLanguage } from '../../interfaceLanguage';
import { useEffect, useRef, useState } from 'react';
import type { ProjectImage, ResultTrashReport } from '../../workspaceProject';
import type { GenerationClient } from '../../workspaceGeneration';
import ConnectedImageHistory from './ConnectedImageHistory';

interface Props {
  client: GenerationClient;
  projectId: string | undefined;
  error: string;
  images: ProjectImage[];
  locked: boolean;
  revision: string | undefined;
  report: ResultTrashReport | undefined;
  onEmpty: (revision: string) => void;
  onBatchRestore?: (ids: string[]) => Promise<string | undefined>;
  onRestore: (id: string) => void;
  onClose: () => void;
}
export default function WorkspaceResultTrash({
  client,
  projectId,
  error,
  images,
  locked,
  revision,
  report,
  onEmpty,
  onRestore,
  onBatchRestore,
  onClose,
}: Props) {
  const [confirmation, setConfirmation] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="workspace-project-dialog"
      data-testid="result-trash-dialog"
      aria-label={tx('결과 휴지통')}
      onCancel={(event) => {
        event.preventDefault();
        if (!locked) onClose();
      }}
    >
      <h2>{tx('결과 휴지통')}</h2>
      <small>{tx('휴지통의 결과도 프로젝트 보관 한도에 포함됩니다.')}</small>
      {images.length === 0 && !report && <p>{tx('휴지통이 비었습니다.')}</p>}
      {report && (
        <p role="status" data-testid="result-trash-report">{tx('결과 자리 {0}개 확보 · PNG 파일', report.removedResults)}{' '}{tx('{0}개 정리 ({1}바이트)', report.deletedFiles, report.deletedBytes.toLocaleString(interfaceLanguage()))}{report.removedResults > 0 &&
            report.deletedBytes === 0 &&
            !report.cleanupIncomplete &&
            tx(' · 이력 복구용 PNG 보존')}
          {report.cleanupIncomplete && tx(' · 일부 파일 정리 보류')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {images.length > 0 && (
        <div className="result-trash-history connected-sidebar-panel">
          <ConnectedImageHistory
            client={client}
            projectId={projectId}
            images={images}
            selected=""
            selectedURL=""
            onSelect={onRestore}
            onBatch={onBatchRestore}
            batchLocked={locked}
            actionLabel={tx('복원')}
            disabled={locked}
          />
        </div>
      )}
      {revision &&
        (confirmation === revision ? (
          <section aria-label={tx('파일 정리 확인')}>
            <p>
              {images.length > 0 &&
                tx('휴지통의 결과 {0}장을 현재 프로젝트에서 비웁니다. ', images.length)}{tx('이력 복구에 필요한 PNG는 보존하고, 사용되지 않는 결과 파일만 지웁니다.')}</p>
            <button
              type="button"
              disabled={locked}
              data-testid="cancel-empty-result-trash"
              onClick={() => setConfirmation(undefined)}
            >{tx('취소')}</button>
            <button
              type="button"
              disabled={locked}
              data-testid="confirm-empty-result-trash"
              onClick={() => {
                setConfirmation(undefined);
                onEmpty(revision);
              }}
            >
              {images.length ? tx('비우기 확인') : tx('파일 정리 확인')}
            </button>
          </section>
        ) : (
          <button
            type="button"
            disabled={locked}
            data-testid="empty-result-trash"
            onClick={() => setConfirmation(revision)}
          >
            {images.length ? tx('휴지통 비우기') : tx('미사용 결과 파일 정리')}
          </button>
        ))}
      <button
        type="button"
        disabled={locked}
        data-testid="result-trash-close"
        onClick={onClose}
      >{tx('닫기')}</button>
    </dialog>
  );
}
