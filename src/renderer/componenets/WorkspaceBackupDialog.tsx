import { tx } from '../../interfaceLanguage';
import { useEffect, useRef, useState } from 'react';
import { projectErrorMessage } from '../projects/projectController';
import type {
  ProjectController,
  ProjectView,
} from '../projects/projectController';

const titles = {
  get export() { return tx('프로젝트 백업'); },
  get import() { return tx('백업에서 복원'); },
  get retry() { return tx('촬영 조합 복원'); },
  get done() { return tx('완료'); },
};

interface Props {
  controller: ProjectController;
  state: ProjectView;
}

export default function WorkspaceBackupDialog({ controller, state }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [excluded, setExcluded] = useState<string[]>([]);
  const backup = state.backupDialog!;
  const locked = !!state.operation || !!state.confirm;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      className="workspace-project-dialog"
      aria-labelledby="workspace-backup-title"
      ref={dialog}
      data-testid="project-backup-dialog"
      onCancel={(event) => {
        event.preventDefault();
        controller.closeBackup();
      }}
    >
      <header className="project-picker-header">
        <h2 id="workspace-backup-title">{titles[backup.kind]}</h2>
        <button
          type="button"
          disabled={locked}
          onClick={() => controller.closeBackup()}
        >{tx('닫기')}</button>
      </header>
      {backup.kind === 'export' && (
        <>
          <p>{tx('‘{0}’의 현재 입력을 저장하고 씬·참조·결과 이미지와 선별 기록을 백업합니다. 백업 폴더를 공유하면 프롬프트와 참조 원본도 함께 전달됩니다.', state.name)}</p>
          <fieldset disabled={locked}>
            <legend>{tx('함께 백업할 촬영 조합')}</legend>
            {backup.recipes.length ? (
              <>
                <p>{tx('이 프로젝트에서 사용할 조합을 선택하세요. 연결된 프리셋도 함께 보관합니다.')}</p>
                {backup.recipes.map((recipe, index) => (
                  <label
                    className="project-backup-recipe"
                    key={recipe.name}
                    htmlFor={`backup-recipe-${index}`}
                  >
                    <input
                      id={`backup-recipe-${index}`}
                      type="checkbox"
                      checked={!excluded.includes(recipe.name)}
                      onChange={(event) => {
                        const { checked } = event.target;
                        setExcluded((names) =>
                          checked
                            ? names.filter((name) => name !== recipe.name)
                            : [...names, recipe.name],
                        );
                      }}
                    />
                    {recipe.name}
                  </label>
                ))}
              </>
            ) : (
              <p>{tx('선택할 조합이 없습니다.')}</p>
            )}
          </fieldset>
          <button
            type="button"
            data-testid="project-backup-write"
            disabled={locked}
            onClick={() =>
              controller.exportBackup(
                backup.recipes.filter(
                  (recipe) => !excluded.includes(recipe.name),
                ),
              )
            }
          >{tx('백업할 위치 선택')}</button>
        </>
      )}
      {backup.kind === 'import' && (
        <>
          <p>{tx('‘{0}’ 백업을 별도 프로젝트로 복원해 엽니다.', backup.name)}</p>
          <p>{tx('함께 복원할 촬영 조합 {0}개', backup.recipes.length)}</p>
          {!!backup.recipes.length && (
            <ul>
              {backup.recipes.map((recipe) => (
                <li key={recipe.name}>{recipe.name}</li>
              ))}
            </ul>
          )}
          <button
            type="button"
            data-testid="project-backup-apply"
            disabled={locked}
            onClick={() => controller.importBackup()}
          >{tx('복원하고 열기')}</button>
        </>
      )}
      {backup.kind === 'retry' && (
        <>
          <p>{tx('프로젝트와 연결된 프리셋을 복원했습니다. 촬영 조합')}{' '}{tx('{0}개는 다시 저장해야 합니다.', backup.recipes.length)}</p>
          <p>{tx('아래 버튼으로 조합만 다시 저장할 수 있습니다. 이 창을 닫았다면 복원한 프로젝트를 편집하기 전에 같은 백업 폴더를 다시 선택하세요.')}</p>
          <button
            type="button"
            data-testid="project-backup-retry"
            disabled={locked}
            onClick={() => controller.retryBackupRecipes()}
          >{tx('촬영 조합 다시 저장')}</button>
        </>
      )}
      {backup.kind === 'done' && <p role="status">{backup.message}</p>}
      {backup.kind === 'done' && backup.restoredRecipes && <>
        <p>{tx('참조 이미지는 복원한 프로젝트에서 해당 씬의 ‘이미지 입력’을 열어 확인하세요.')}</p>
        {backup.restoredRecipes.length > 0 && <>
          <p>{tx('백업에 담긴 촬영 조합 {0}개 · 자동화 → 조합으로 예약 → 저장한 조합', backup.restoredRecipes.length)}</p>
          <ul>{backup.restoredRecipes.map(name => <li key={name}>{name}</li>)}</ul>
        </>}
      </>}
      {state.backupNotice && <p role="alert">{state.backupNotice}</p>}
      {state.error && <p role="alert">{projectErrorMessage(state.error)}</p>}
      {state.operation && <p role="status">{state.backupProgress ?? state.operation}</p>}
    </dialog>
  );
}
