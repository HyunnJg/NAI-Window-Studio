/* eslint react/require-default-props: ["error", {"functions": "defaultArguments"}] */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ProjectController,
  projectErrorMessage,
} from '../projects/projectController';
import { copyAssetBytes, isProjectCapacityCode } from '../../workspaceProject';
import WorkspaceBackupDialog from './WorkspaceBackupDialog';
import ProjectTrashSelection, { projectDetails } from './ProjectTrashSelection';
import './WorkspaceProjectControls.css';

interface Props {
  controller: ProjectController;
  locked: boolean;
  mode: 'bar' | 'dialogs';
  connected?: boolean;
}
export default function WorkspaceProjectControls({
  controller,
  locked,
  mode,
  connected = false,
}: Props) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const [query, setQuery] = useState('');
  const [deleteId, setDeleteId] = useState('');
  const [copying, setCopying] = useState(false);
  const [includeResults, setIncludeResults] = useState(true);
  const copyDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (copying) copyDialog.current?.showModal();
  }, [copying]);
  useEffect(() => {
    setQuery('');
    setDeleteId('');
  }, [state.panel, state.showTrash]);
  const label = (p: (typeof state.projects)[number]) =>
    p.name ?? `프로젝트 ${p.id.slice(0, 8)}`;
  const matches = state.projects
    .filter((p) =>
      `${label(p)} ${p.id}`
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(b.id === state.id) - Number(a.id === state.id) ||
        label(a).localeCompare(label(b), 'ko', { numeric: true }),
    );
  const emptyList = state.showTrash
    ? '휴지통이 비었습니다.'
    : '저장된 프로젝트가 없습니다.';
  const search = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (state.panel && panel.current && !panel.current.open) {
      panel.current.showModal();
      search.current?.focus();
    }
    if (!state.panel && panel.current?.open) panel.current.close();
  }, [state.panel]);
  useEffect(() => {
    if (state.confirm && !confirm.current?.open) confirm.current?.showModal();
    if (!state.confirm && confirm.current?.open) confirm.current.close();
  }, [state.confirm]);
  const unavailable = !controller.available();
  const copyImages = copying && includeResults ? [...state.imageRecords, ...state.trashedImages] : [];
  const nameInput = (
    <label htmlFor="workspace-project-name">
      프로젝트 이름
      <input
        id="workspace-project-name"
        aria-label="프로젝트 이름"
        value={state.name}
        maxLength={120}
        onChange={(e) => controller.setName(e.target.value)}
        disabled={locked || unavailable}
      />
    </label>
  );
  const extraActions = (
    <>
      {connected ? (
        <button
          type="button"
          data-testid="project-copy"
          disabled={locked || unavailable}
          onClick={() => {
            setIncludeResults(true);
            setCopying(true);
          }}
        >
          현재 프로젝트 복제…
        </button>
      ) : (
        <>
          <button
            type="button"
            data-testid="project-copy"
            onClick={() => {
              controller.copy();
            }}
            disabled={locked || unavailable}
          >
            결과 포함 복제
          </button>
          <button
            type="button"
            data-testid="project-input-copy"
            onClick={() => {
              controller.copy(true);
            }}
            disabled={locked || unavailable}
          >
            입력만 복제
          </button>
        </>
      )}
      {connected && controller.canBackup() && (
        <button
          type="button"
          data-testid="project-backup"
          disabled={locked}
          onClick={() => controller.chooseBackupRecipes()}
        >
          프로젝트 백업
        </button>
      )}
      {connected && controller.canRestoreBackup() && (
        <button
          type="button"
          data-testid="project-backup-restore"
          disabled={locked}
          onClick={() => controller.inspectBackup()}
        >
          백업에서 복원
        </button>
      )}
    </>
  );
  return (
    <>
      {mode !== 'dialogs' && (
        <section
          className="workspace-project-controls"
          aria-label="작업실 프로젝트"
          data-testid="project-controls"
        >
          {connected ? (
            <button
              type="button"
              className="project-name-button"
              data-testid="project-list"
              aria-label={`${state.name || '새 프로젝트'} · 프로젝트 관리`}
              title="프로젝트 관리"
              aria-haspopup="dialog"
              disabled={locked || unavailable}
              onClick={() => controller.list()}
            >
              {state.name || '새 프로젝트'} ▾
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="project-new"
                onClick={() => {
                  controller.newProject();
                }}
                disabled={locked}
              >
                새 프로젝트
              </button>
              {nameInput}
            </>
          )}
          <strong data-testid="project-dirty">
            {controller.dirty() && '미저장 변경'}
            {!controller.dirty() &&
              state.id &&
              !state.operation &&
              !state.error && (
                <span aria-label="저장됨" title="저장됨">
                  ✓
                </span>
              )}
            {state.operation && (
              <span aria-label="저장 중" className="workspace-working">
                ◌
              </span>
            )}
            {state.error && '확인 필요'}
            {!connected && !controller.dirty() && !state.id && '새 프로젝트'}
          </strong>
          <button
            type="button"
            data-testid="project-save"
            onClick={() => {
              controller.save();
            }}
            disabled={locked || unavailable}
          >
            저장
          </button>
          {!connected && (
            <>
              <button
                type="button"
                data-testid="project-list"
                onClick={() => {
                  controller.list();
                }}
                disabled={locked || unavailable}
              >
                프로젝트 열기
              </button>
              {extraActions}
            </>
          )}
          {state.lastTrashedProject && (
            <button
              type="button"
              data-testid="undo-project-trash"
              disabled={locked || unavailable}
              onClick={() =>
                controller.restoreProject(state.lastTrashedProject!.id, true)
              }
            >
              프로젝트 복원
            </button>
          )}
          {state.error === 'PROJECT_SERVICE_STOPPED' && (
            <button
              type="button"
              data-testid="restart-project-storage"
              onClick={() => {
                controller.restartStorage();
              }}
              disabled={!!state.operation || unavailable}
            >
              저장 기능 다시 시작
            </button>
          )}
          {state.id && isProjectCapacityCode(state.error) && (
            <button
              type="button"
              disabled={locked || unavailable}
              onClick={() => controller.copy(true)}
            >
              입력만 새 프로젝트로
            </button>
          )}
          {(!connected ||
            state.error ||
            (state.backupProgress && !state.backupDialog)) && (
            <p role={state.error ? 'alert' : 'status'}>
              {unavailable && '데스크톱에서 사용할 수 있습니다.'}
              {!unavailable && state.error && projectErrorMessage(state.error)}
              {!unavailable &&
                !state.error &&
                (state.backupProgress ?? state.operation)}
            </p>
          )}
          {!connected && state.images > 0 && (
            <small>
              원본 PNG {state.images}장 보관 ·{' '}
              {connected
                ? '결과 영역에서 저장된 PNG를 열 수 있습니다.'
                : '이 화면의 PNG 표시/생성 연결은 후속입니다.'}
            </small>
          )}
        </section>
      )}
      {mode !== 'bar' && (
        <>
          {state.backupDialog && (
            <WorkspaceBackupDialog controller={controller} state={state} />
          )}
          <dialog
            className={`workspace-project-dialog${connected ? ' project-manager' : ''}`}
            ref={panel}
            aria-label={connected ? '프로젝트 관리' : '프로젝트 열기와 복구'}
            data-testid="project-dialog"
            onCancel={(e) => {
              e.preventDefault();
              controller.closePanel();
            }}
          >
            <header className="project-picker-header">
              <h2>{connected ? '프로젝트 관리' : '프로젝트 열기'}</h2>
              <button
                type="button"
                data-testid="project-dialog-close"
                onClick={() => controller.closePanel()}
                disabled={!!state.operation}
              >
                닫기
              </button>
            </header>
            {connected && (
              <section
                className="project-manager-actions"
                aria-label="현재 작업 프로젝트"
              >
                {nameInput}
                <button
                  type="button"
                  disabled={locked || !controller.dirty()}
                  onClick={async () => {
                    if (await controller.save())
                      await controller.list(state.showTrash);
                  }}
                >
                  저장
                </button>
                <button
                  type="button"
                  data-testid="project-new"
                  disabled={locked}
                  onClick={() => controller.newProject()}
                >
                  새 프로젝트
                </button>
                {extraActions}
              </section>
            )}
            <input
              type="search"
              ref={search}
              className="project-search"
              aria-label="프로젝트 검색"
              placeholder="이름 또는 ID로 검색"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setDeleteId('');
              }}
            />
            <nav
              className="project-picker-tools"
              aria-label="프로젝트 목록 종류"
            >
              <button
                type="button"
                data-testid="project-active-tab"
                aria-pressed={!state.showTrash}
                disabled={!!state.operation}
                onClick={() => controller.list(false)}
              >
                프로젝트
              </button>
              <button
                type="button"
                data-testid="project-trash-tab"
                aria-pressed={state.showTrash}
                disabled={!!state.operation}
                onClick={() => controller.list(true)}
              >
                휴지통
              </button>
              <button
                type="button"
                aria-label="목록 새로 고침"
                title="목록 새로 고침"
                disabled={!!state.operation}
                onClick={() => controller.list(state.showTrash)}
              >
                ↻
              </button>
            </nav>
            {connected && state.showTrash ? (
              state.panel && (
                <ProjectTrashSelection
                  key={query}
                  projects={matches}
                  controller={controller}
                  locked={locked || !!state.operation}
                />
              )
            ) : (
              <div className="project-list">
                {matches.map((p) => (
                  <article key={p.id}>
                    {state.showTrash ? (
                      <>
                        <strong>{label(p)}</strong>{' '}
                        <small>{p.id.slice(0, 8)}</small>
                        {!p.deleting && (
                          <button
                            type="button"
                            data-project-restore={p.id}
                            disabled={locked || !!state.operation}
                            onClick={() => controller.restoreProject(p.id)}
                          >
                            복원
                          </button>
                        )}
                        <button
                          type="button"
                          data-project-purge={p.id}
                          disabled={locked || !!state.operation}
                          onClick={() => setDeleteId(p.id)}
                        >
                          {p.deleting ? '삭제 마치기' : '영구 삭제'}
                        </button>
                        {deleteId === p.id && (
                          <div className="project-delete-check">
                            <span>
                              이 프로젝트의 이미지·입력·저장 이력을 영구
                              삭제할까요? 복원할 수 없습니다.
                            </span>
                            <button
                              type="button"
                              onClick={() => setDeleteId('')}
                            >
                              취소
                            </button>
                            <button
                              type="button"
                              data-project-purge-confirm={p.id}
                              disabled={locked || !!state.operation}
                              onClick={() => {
                                setDeleteId('');
                                controller.purgeProject(p.id);
                              }}
                            >
                              영구 삭제
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          className="project-open-row"
                          type="button"
                          data-project-open={p.id}
                          onClick={() => controller.open(p.id)}
                          disabled={!!state.operation}
                        >
                          <strong>{label(p)}</strong>
                          <small>
                            {p.id === state.id ? '현재 프로젝트 · ' : ''}
                            {connected ? projectDetails(p) : p.id.slice(0, 8)}
                          </small>
                        </button>
                        <details className="project-row-actions">
                          <summary aria-label={`${label(p)} 관리`}>
                            관리
                          </summary>
                          <button
                            type="button"
                            data-project-history={p.id}
                            disabled={!!state.operation}
                            onClick={() => controller.inspect(p.id)}
                          >
                            이력 확인
                          </button>
                          <button
                            type="button"
                            data-project-trash={p.id}
                            disabled={locked || !!state.operation}
                            onClick={() => setDeleteId(p.id)}
                          >
                            삭제
                          </button>
                        </details>
                        {deleteId === p.id && (
                          <div className="project-delete-check">
                            <span>이 프로젝트를 휴지통으로 옮길까요?</span>
                            <button
                              type="button"
                              onClick={() => setDeleteId('')}
                            >
                              취소
                            </button>
                            <button
                              type="button"
                              data-project-trash-confirm={p.id}
                              disabled={locked || !!state.operation}
                              onClick={() => {
                                setDeleteId('');
                                controller.trashProject(p.id);
                              }}
                            >
                              휴지통으로 이동
                            </button>
                          </div>
                        )}
                      </>
                    )}
                    {p.error && <p>{projectErrorMessage(p.error)}</p>}
                  </article>
                ))}
              </div>
            )}
            {state.operation && <p role="status">{state.operation}</p>}
            {!state.operation && matches.length === 0 && (
              <p>{query.trim() ? '검색 결과가 없습니다.' : emptyList}</p>
            )}
            {state.showTrash && (
              <small>원본 이미지와 이력은 함께 보관됩니다.</small>
            )}
            {!state.showTrash && state.target && (
              <section aria-label="복구 이력">
                <h3>선택한 프로젝트 이력</h3>
                <p>선택한 저장본을 새 프로젝트로 복구합니다.</p>
                {state.history.length === 0 ? (
                  <p>보관된 이전 이력이 없습니다.</p>
                ) : (
                  state.history.map((hash) => (
                    <button
                      type="button"
                      key={hash}
                      data-project-recover={hash}
                      onClick={() => {
                        controller.recover(state.target, hash);
                      }}
                      disabled={!!state.operation}
                    >
                      {hash.slice(0, 12)} 복사 복구
                    </button>
                  ))
                )}
              </section>
            )}
            {state.error && (
              <p role="alert">{projectErrorMessage(state.error)}</p>
            )}
          </dialog>
          {copying && (
            <dialog
              className="workspace-project-dialog"
              ref={copyDialog}
              aria-label="현재 프로젝트 복제"
              onCancel={(e) => {
                e.preventDefault();
                if (!locked) setCopying(false);
              }}
            >
              <h2>현재 프로젝트 복제</h2>
              <p>{state.name}의 현재 입력과 씬을 새 프로젝트로 복제합니다.</p>
              <label>
                <input
                  type="checkbox"
                  checked={includeResults}
                  disabled={locked}
                  onChange={(e) => setIncludeResults(e.target.checked)}
                />{' '}
                결과 이미지 포함
              </label>
              <p>결과 {copyImages.length}장 · 참조 포함 이미지 약 {Math.ceil(copyAssetBytes(controller.content(), copyImages) / 1024 / 1024).toLocaleString()} MiB</p>
              {state.error && (
                <p role="alert">{projectErrorMessage(state.error)}</p>
              )}
              <div>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => setCopying(false)}
                >
                  취소
                </button>
                <button
                  type="button"
                  data-testid="project-copy-apply"
                  disabled={locked}
                  onClick={async () => {
                    if (await controller.copy(!includeResults))
                      setCopying(false);
                  }}
                >
                  복제하고 열기
                </button>
              </div>
            </dialog>
          )}
          <dialog
            className="workspace-project-dialog"
            ref={confirm}
            aria-label="미저장 변경 확인"
            data-testid="project-confirm"
            onCancel={(e) => {
              e.preventDefault();
              controller.confirm('cancel');
            }}
          >
            <h2>미저장 변경이 있습니다</h2>
            <p>{state.confirm} 전에 변경 내용을 저장할까요?</p>
            {state.error && (
              <p role="alert">{projectErrorMessage(state.error)}</p>
            )}
            {state.error === 'PROJECT_SERVICE_STOPPED' && (
              <button
                type="button"
                data-testid="restart-project-storage-confirm"
                onClick={() => {
                  controller.restartStorage();
                }}
                disabled={!!state.operation || unavailable}
              >
                저장 기능 다시 시작
              </button>
            )}
            <button
              type="button"
              data-testid="project-confirm-save"
              onClick={() => {
                controller.confirm('save');
              }}
              disabled={!!state.operation}
            >
              저장하고 계속
            </button>
            <button
              type="button"
              data-testid="project-confirm-discard"
              onClick={() => {
                controller.confirm('discard');
              }}
              disabled={!!state.operation}
            >
              저장하지 않고 계속
            </button>
            <button
              type="button"
              data-testid="project-confirm-cancel"
              onClick={() => {
                controller.confirm('cancel');
              }}
              disabled={!!state.operation}
            >
              취소
            </button>
          </dialog>
        </>
      )}
    </>
  );
}
