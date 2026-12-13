import { tx, interfaceLanguage } from '../../interfaceLanguage';
import { useEffect, useState } from 'react';
import type { ProjectListing } from '../../workspaceProject';
import {
  projectErrorMessage,
  type ProjectController,
  type ProjectView,
} from '../projects/projectController';

function projectDetails(project: ProjectListing) {
  return [
    project.modifiedAt !== undefined &&
      new Date(project.modifiedAt).toLocaleString(interfaceLanguage()),
    project.resultCount !== undefined && tx('결과 {0}장', project.resultCount),
    project.id.slice(0, 8),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function projectLabel(project: ProjectListing) {
  return project.name ?? tx('프로젝트 {0}', project.id.slice(0, 8));
}

export default function ProjectSelection({
  projects,
  state,
  controller,
  locked,
  filtered,
}: {
  projects: ProjectListing[];
  state: ProjectView;
  controller: ProjectController;
  locked: boolean;
  filtered: boolean;
}) {
  const [selected, setSelected] = useState(new Set<string>());
  const [confirmation, setConfirmation] = useState<{
    source: ProjectListing[];
    targets: ProjectListing[];
    single?: string;
  }>();
  const pending =
    confirmation?.source === state.projects ? confirmation : undefined;
  const chosen = projects.filter((p) => selected.has(p.id));
  const all = chosen.length === projects.length;
  const { showTrash, operation, batchNotice, error } = state;
  const disabled = locked || !!pending;
  useEffect(() => {
    const present = new Set(state.projects.map((p) => p.id));
    setSelected(
      (previous) => new Set([...previous].filter((id) => present.has(id))),
    );
    setConfirmation(undefined);
  }, [state.projects]);

  function ask(targets: ProjectListing[], single?: string) {
    setConfirmation({ source: state.projects, targets, single });
  }
  function apply(targets: ProjectListing[], restore = false) {
    const ids = targets.map((p) => p.id);
    setConfirmation(undefined);
    if (!pending?.single) setSelected(new Set(ids));
    if (showTrash)
      controller.changeTrashedProjects(ids, restore ? 'restore' : 'purge');
    else if (pending?.single) controller.trashProject(pending.single);
    else controller.trashProjects(ids);
  }

  const confirm = pending && (
    <section
      className="project-delete-check"
      aria-label={showTrash ? tx('프로젝트 영구 삭제 확인') : tx('프로젝트 이동 확인')}
    >
      <strong>
        {showTrash
          ? tx('{0}개 프로젝트의 이미지·입력·이력을 영구 삭제합니다. 복원할 수 없습니다.', pending.targets.length)
          : tx('프로젝트 {0}개를 휴지통으로 옮길까요?', pending.targets.length)}
      </strong>
      {!pending.single && (
        <ul>
          {pending.targets.map((p) => (
            <li key={p.id}>
              {projectLabel(p)} · {p.id.slice(0, 8)}
              {state.id === p.id && tx(' · 현재 프로젝트')}
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => setConfirmation(undefined)}>{tx('취소')}</button>
      <button
        type="button"
        disabled={locked}
        data-project-trash-confirm={showTrash ? undefined : pending.single}
        data-testid={
          showTrash ? 'project-purge-confirm' : 'project-move-confirm'
        }
        onClick={() => apply(pending.targets)}
      >{tx('{0}개', pending.targets.length)}{' '}
        {showTrash ? tx('영구 삭제 확인') : tx('휴지통으로 이동')}
      </button>
    </section>
  );

  return (
    <>
      <div
        className="project-batch"
        role="group"
        aria-label={tx('프로젝트 일괄 작업')}
      >
        {pending && !pending.single
          ? confirm
          : projects.length > 0 && (
              <>
                <button
                  type="button"
                  data-testid="project-select-all"
                  disabled={disabled}
                  onClick={() => {
                    setConfirmation(undefined);
                    setSelected(new Set(all ? [] : projects.map((p) => p.id)));
                  }}
                >
                  {all
                    ? tx('선택 해제')
                    : filtered
                      ? tx('검색 결과 전체 선택')
                      : tx('전체 선택')}
                </button>
                <span>{tx('{0} / {1}개 선택', chosen.length, projects.length)}</span>
                {showTrash && (
                  <button
                    type="button"
                    data-testid="project-restore-selection"
                    disabled={
                      disabled || !chosen.length || chosen.some((p) => p.deleting)
                    }
                    onClick={() => apply(chosen, true)}
                  >{tx('{0}개 복원', chosen.length)}</button>
                )}
                <button
                  type="button"
                  data-testid={
                    showTrash
                      ? 'project-purge-selection'
                      : 'project-move-selection'
                  }
                  disabled={disabled || !chosen.length}
                  onClick={() => ask(chosen)}
                >{tx('{0}개', chosen.length)}{' '}
                  {showTrash ? tx('영구 삭제…') : tx('휴지통으로 이동…')}
                </button>
                {showTrash && !filtered && (
                  <button
                    type="button"
                    className="project-empty"
                    data-testid="project-empty-trash"
                    disabled={disabled}
                    onClick={() => ask(projects)}
                  >{tx('휴지통 비우기 ({0}개)…', projects.length)}</button>
                )}
              </>
            )}
        {(operation || batchNotice) && (
          <span role="status">{operation || batchNotice}</span>
        )}
        {error && <span role="alert">{projectErrorMessage(error)}</span>}
      </div>
      <div className="project-list">
        {projects.map((p) => {
          const choice = (
            <input
              type="checkbox"
              aria-label={tx('{0} · {1} 선택', projectLabel(p), p.id.slice(0, 8))}
              data-project-choice={p.id}
              checked={selected.has(p.id)}
              disabled={disabled}
              onChange={() => {
                const next = new Set(selected);
                if (next.has(p.id)) next.delete(p.id);
                else next.add(p.id);
                setSelected(next);
              }}
            />
          );
          return (
            <article key={p.id}>
              {showTrash ? (
                <>
                  <label>
                    {choice}
                    {projectLabel(p)} · {projectDetails(p)}{' '}
                    {p.deleting && tx('· 삭제 진행 중')}
                  </label>
                  <div className="project-row-actions">
                    {!p.deleting && (
                      <button
                        type="button"
                        data-project-restore={p.id}
                        disabled={disabled}
                        onClick={() => controller.changeTrashedProjects([p.id], 'restore')}
                      >{tx('복원')}</button>
                    )}
                    <button
                      type="button"
                      data-project-purge={p.id}
                      disabled={disabled}
                      onClick={() => ask([p], p.id)}
                    >
                      {p.deleting ? tx('삭제 마치기') : tx('영구 삭제…')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {choice}
                  <button
                    className="project-open-row"
                    type="button"
                    data-project-open={p.id}
                    onClick={() => controller.open(p.id)}
                    disabled={disabled}
                  >
                    <strong>{projectLabel(p)}</strong>
                    <small>
                      {p.id === state.id && tx('현재 프로젝트 · ')}
                      {projectDetails(p)}
                    </small>
                  </button>
                  <div className="project-row-actions">
                    <button
                      type="button"
                      data-project-history={p.id}
                      aria-expanded={state.target === p.id}
                      disabled={disabled}
                      onClick={() => controller.inspect(p.id)}
                    >
                      {state.target === p.id ? tx('이력 접기') : tx('이력 확인')}
                    </button>
                    <button
                      type="button"
                      data-project-trash={p.id}
                      disabled={disabled}
                      onClick={() => ask([p], p.id)}
                    >{tx('삭제')}</button>
                  </div>
                  {state.target === p.id && (
                    <section aria-label={tx('복구 이력')}>
                      <h3>{tx('선택한 프로젝트 이력')}</h3>
                      <p>{tx('선택한 저장본을 새 프로젝트로 복구합니다.')}</p>
                      {state.history.length === 0 ? (
                        <p>{tx('보관된 이전 이력이 없습니다.')}</p>
                      ) : (
                        state.history.map((hash) => (
                          <button
                            type="button"
                            key={hash}
                            data-project-recover={hash}
                            onClick={() => {
                              controller.recover(p.id, hash);
                            }}
                            disabled={disabled}
                          >{tx('{0} 복사 복구', hash.slice(0, 12))}</button>
                        ))
                      )}
                    </section>
                  )}
                </>
              )}
              {pending?.single === p.id && confirm}
              {p.error && <p>{projectErrorMessage(p.error)}</p>}
            </article>
          );
        })}
      </div>
    </>
  );
}
