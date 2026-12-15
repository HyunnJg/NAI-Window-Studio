import { tx } from '../../interfaceLanguage';
import { REFERENCE_COUNT_NOTICE } from '../../workspaceReference';
import type {
  GenerationFailure,
  GenerationQueueItem,
  GenerationQueueState,
  GenerationSettings,
} from '../../workspaceGeneration';

export function queueItemLabel(item: GenerationQueueItem) {
  return item.candidateLabel === undefined
    ? tx('{0}회', item.repeat)
    : tx('후보 {0} · {1}', item.repeat, item.candidateLabel.trim() || tx('(빈 값)'));
}

export const ANLAS_STEP_WARNING =
  '28스텝 또는 1024×1024 픽셀 면적을 초과하면 Anlas가 사용될 수 있습니다.';

export function requiresAnlasWarning(
  settings: Pick<GenerationSettings, 'steps'> &
    Partial<Pick<GenerationSettings, 'width' | 'height'>>,
) {
  return (
    settings.steps > 28 ||
    (settings.width ?? 0) * (settings.height ?? 0) > 1024 ** 2
  );
}

export function generationMessage(
  error: unknown,
  scenes: readonly { id: string; name: string }[] = [],
): string {
  const e = error as Partial<GenerationFailure>;
  const detail: Record<string, string> = {
    OFFLINE:
      tx('오프라인입니다. API 토큰 설정에서 연결 모드를 변경하고 재시작하세요.'),
    UNSUPPORTED_DRAFT:
      tx('모델과 이미지 크기, V5 캐릭터(자동 배치·최대 22명)를 확인하세요. 조각 이름 누락·순환 참조 또는 단독 | 기호가 있는지도 확인하세요.'),
    INPAINT_SIZE_MISMATCH:
      tx('씬 해상도와 인페인팅 이미지 크기가 다릅니다. 씬을 원래 해상도로 되돌리거나, 현재 해상도에서 원본을 다시 추가하고 마스크를 그려 주세요.'),
    INVALID_INPUT:
      tx('생성 설정을 확인하세요. 고정 시드는 0~4294967295 사이의 정수로 입력해 주세요.'),
    TOKEN_MISSING: tx('API 토큰 설정에서 Persistent API Token을 입력하세요.'),
    STORE_UNREADABLE:
      tx('저장된 토큰을 읽지 못했습니다. API 토큰 설정에서 로컬 읽기 확인을 해주세요.'),
    STORE_VERSION:
      tx('저장된 토큰 형식을 읽지 못했습니다. API 토큰 설정에서 복구 안내를 확인하세요.'),
    CONFIRMATION_EXPIRED:
      tx('확인이 만료됐거나 이미 사용됐습니다. 입력 저장 후 새 설정을 확인하세요.'),
    GENERATION_BODY_LIMIT:
      tx('이미지를 포함한 요청 한 건이 8 MiB를 넘습니다. 이미지 입력에서 불필요한 참조를 해제하거나 세부 묘사가 적은 이미지로 교체해 주세요.'),
    QUEUE_LIMIT:
      tx('예약은 최대 60건입니다. 참조 이미지·프롬프트 크기가 큰 경우 예약 횟수를 줄여 주세요.'),
    GENERATION_BUSY: tx('진행 중 요청이나 저장하지 못한 결과를 먼저 처리하세요.'),
    CANCELLED: e.mayHaveReachedServer ? tx('수신 중단 확인') : tx('전송 전 취소'),
    TIMEOUT: tx('응답 기한을 넘었습니다.'),
    RESULT_SAVE_FAILED:
      tx('PNG는 받았지만 저장 결과를 확정하지 못했습니다. 결과만 다시 저장하면 API를 재호출하지 않습니다.'),
    PROJECT_BUSY:
      tx('남은 저장 잠금이 있습니다. 프로젝트를 새 복사본으로 계속한 뒤 새로 확인하세요.'),
    PROJECT_REFERENCE_COUNT: REFERENCE_COUNT_NOTICE(),
    PROJECT_IMAGE_TOO_LARGE:
      tx('전송용 PNG가 5 MiB를 초과합니다. 다른 이미지를 선택하세요.'),
    PROJECT_LIMIT:
      tx('프로젝트 보관 한도에 가깝습니다. 새 프로젝트에서 계속하세요.'),
    PROJECT_CONFLICT:
      tx('프로젝트가 변경됐습니다. 다시 열어 저장 상태를 확인하세요.'),
  };
  let text =
    detail[e.code ?? ''] ??
    tx('요청 또는 결과를 처리하지 못했습니다. 입력은 유지되며 자동 재시도하지 않습니다.');
  if (e.code === 'QUEUE_INPUT_CHANGED') {
    const name = scenes.find((scene) => scene.id === e.conflictSceneId)?.name;
    text = name
      ? tx('예약한 씬 “{0}”의 입력이 바뀌었거나 씬이 삭제됐습니다. 예약 당시 입력을 복원한 뒤 미전송 작업을 다시 확인하세요. 복원이 어렵다면 그 씬의 미전송 작업만 제외할 수 있습니다.', name)
      : tx('예약한 씬의 입력이 바뀌었거나 씬이 삭제됐습니다. 예약 당시 입력을 복원한 뒤 미전송 작업을 다시 확인하세요. 복원이 어렵다면 그 씬의 미전송 작업만 제외할 수 있습니다.');
    text += tx(' 보관 중인 빈 카드 편집도 입력 변경으로 셉니다.');
  }
  if (e.httpStatus === 401)
    text = tx('토큰 인증이 거부됐습니다. API 토큰 설정을 확인하세요.');
  if (e.httpStatus === 402)
    text = tx('계정의 잔액·사용 조건을 NovelAI 웹에서 확인하세요.');
  if (e.httpStatus === 429)
    text = tx('요청 한도에 도달했습니다. 자동 재시도하지 않습니다.');
  if (e.mayHaveReachedServer)
    text += tx(' 서버가 이미 처리했거나 사용량이 소모됐을 수 있습니다.');
  return text;
}
export function availableQueueSceneIds(
  ids: string[],
  scenes: readonly { id: string }[],
): string[] {
  const valid = new Set(scenes.map((scene) => scene.id));
  return ids.every((id) => valid.has(id))
    ? ids
    : ids.filter((id) => valid.has(id));
}

export function scenesWithoutPicks(
  selected: readonly string[],
  visibleImages: readonly { id: string; sceneId: string }[],
  picks: ReadonlySet<string>,
) {
  const covered = new Set(
    visibleImages
      .filter((image) => picks.has(image.id))
      .map((image) => image.sceneId),
  );
  return selected.filter((id) => !covered.has(id));
}

export function queueCompletionMessage(
  queue: GenerationQueueState | undefined,
  stopRequested: boolean,
  retryId?: string,
) {
  if (retryId && queue?.items.some(item => item.id === retryId && item.status === 'done'))
    return stopRequested ? tx('중단보다 먼저 완료') : tx('완료');
  if (stopRequested && queue?.items.some(item => item.status === 'pending'))
    return tx('남은 요청 전송을 중단했습니다. 저장된 결과는 유지됩니다.');
  return stopRequested ? tx('중단보다 먼저 완료') : queue?.stopped ? tx('중지됨') : tx('완료');
}

export function queueOutcome(queue: GenerationQueueState | undefined, retryFailure?: GenerationFailure) {
  const item = queue?.items.find((value) => value.id === queue.stoppedItemId);
  const error = retryFailure ?? (
    item &&
    (item.status === 'pending' ||
      item.status === 'failed' ||
      item.status === 'result-pending')
      ? item.error
      : undefined);
  return {
    error,
    pending: !!queue?.items.some((value) => value.status === 'result-pending'),
    storageStopped:
      error?.projectCode === 'PROJECT_SERVICE_STOPPED' ||
      error?.code === 'PROJECT_SERVICE_STOPPED',
  };
}
