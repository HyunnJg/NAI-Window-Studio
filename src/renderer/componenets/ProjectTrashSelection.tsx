import { useState } from 'react';
import type { ProjectListing } from '../../workspaceProject';
import {
  projectErrorMessage,
  type ProjectController,
} from '../projects/projectController';

export function projectDetails(project: ProjectListing) {
  return [
    project.modifiedAt !== undefined &&
      new Date(project.modifiedAt).toLocaleString('ko-KR'),
    project.resultCount !== undefined && `결과 ${project.resultCount}장`,
    project.id.slice(0, 8),
  ]
    .filter(Boolean)
    .join(' · ');
}

export default function ProjectTrashSelection({
  projects,
  controller,
  locked,
}: {
  projects: ProjectListing[];
  controller: ProjectController;
  locked: boolean;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const chosen = projects.filter((p) => selected.includes(p.id));
  const apply = async (action: 'restore' | 'purge') => {
    setConfirming(false);
    if (
      await controller.changeTrashedProjects(
        chosen.map((p) => p.id),
        action,
      )
    )
      setSelected([]);
  };
  return (
    <>
      <div className="project-list">
        {projects.map((p) => (
          <article key={p.id}>
            <label>
              <input
                type="checkbox"
                data-project-choice={p.id}
                checked={selected.includes(p.id)}
                disabled={locked || confirming}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? [...selected, p.id]
                      : selected.filter((id) => id !== p.id),
                  )
                }
              />
              {p.name ?? '프로젝트'} · {projectDetails(p)}{' '}
              {p.deleting && '· 삭제 진행 중'}
            </label>
            {p.error && <p>{projectErrorMessage(p.error)}</p>}
          </article>
        ))}
      </div>
      {projects.length > 0 &&
        (confirming ? (
          <section
            className="project-delete-check"
            aria-label="프로젝트 영구 삭제 확인"
          >
            <strong>
              {chosen.length}개 프로젝트의 이미지·입력·이력을 영구 삭제합니다.
              복원할 수 없습니다.
            </strong>
            <ul>
              {chosen.map((p) => (
                <li key={p.id}>
                  {p.name ?? '프로젝트'} · {p.id.slice(0, 8)}
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setConfirming(false)}>
              취소
            </button>
            <button
              type="button"
              disabled={locked || !chosen.length}
              data-testid="project-purge-confirm"
              onClick={() => apply('purge')}
            >
              {chosen.length}개 영구 삭제 확인
            </button>
          </section>
        ) : (
          <div>
            <button
              type="button"
              data-testid="project-restore-selection"
              disabled={
                locked || !chosen.length || chosen.some((p) => p.deleting)
              }
              onClick={() => apply('restore')}
            >
              {chosen.length}개 복원
            </button>
            <button
              type="button"
              data-testid="project-purge-selection"
              disabled={locked || !chosen.length}
              onClick={() => setConfirming(true)}
            >
              {chosen.length}개 영구 삭제…
            </button>
          </div>
        ))}
    </>
  );
}
