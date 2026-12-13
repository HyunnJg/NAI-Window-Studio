import { tx } from '../../interfaceLanguage';
export type RestartFailure =
  'WORKSPACE_PENDING' | 'SAVE_FAILED' | 'PROJECT_NOT_READY';

export async function prepareRestart(
  busy: () => boolean,
  prepareLeave: () => Promise<boolean>,
): Promise<RestartFailure | undefined> {
  if (busy()) return 'WORKSPACE_PENDING';
  try {
    if (!(await prepareLeave())) return 'PROJECT_NOT_READY';
  } catch {
    return 'SAVE_FAILED';
  }
  return busy() ? 'WORKSPACE_PENDING' : undefined;
}

export function restartFailureMessage(failure: RestartFailure): string {
  const messages = {
    WORKSPACE_PENDING: tx('새 작업실의 대기열을 마치거나 비워 주세요.'),
    PROJECT_NOT_READY:
      tx('새 작업실의 저장·복사 또는 취소 선택을 확인해 주세요. 입력은 유지됩니다.'),
    SAVE_FAILED: tx('프로젝트를 저장하지 못해 재시작을 중단했습니다.'),
  };
  return messages[failure];
}
