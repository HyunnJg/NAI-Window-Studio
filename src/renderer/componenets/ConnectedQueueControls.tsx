import { queueItemLabel } from '../generation/generationPresentation';
/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import { useState, useEffect } from 'react';
import type { GenerationQueueState } from '../../workspaceGeneration';
import type { WorkspaceScene } from '../preview/workspaceDraft';

interface Props {
  scenes: WorkspaceScene[];
  selected: string[];
  repeats: string;
  intervalText: string;
  intervalValid: boolean;
  onIntervalChange: (value: string) => void;
  queue: GenerationQueueState | undefined;
  aiStarted: boolean;
  disabled: boolean;
  canPrepare: boolean;
  offline: boolean;
  reviewing: boolean;
  running: boolean;
  onSelection: (ids: string[]) => void;
  onRepeats: (value: string) => void;
  onPrepare: () => void;
  onResume: () => void;
  onStop: () => void;
  hasResult: (id: string) => boolean;
  onResult: (id: string) => void;
  onClear: () => void;
  conflict: { sceneId: string; name: string; count: number } | undefined;
  onExclude: () => void;
}
const labels = {
  pending: '미전송',
  preparing: '준비 중',
  running: '생성 중',
  done: '✓',
  failed: '실패',
  'result-pending': '결과 저장 필요',
  skipped: '제외',
};
export default function ConnectedQueueControls({
  scenes,
  selected,
  repeats,
  intervalText,
  intervalValid,
  onIntervalChange,
  queue,
  aiStarted,
  disabled,
  canPrepare,
  offline,
  reviewing,
  running,
  onSelection,
  onRepeats,
  onPrepare,
  onResume,
  onStop,
  hasResult,
  onResult,
  onClear,
  conflict,
  onExclude,
}: Props) {
  const [excludeConfirmed, setExcludeConfirmed] = useState(false);
  useEffect(
    () => setExcludeConfirmed(false),
    [queue?.id, conflict?.sceneId, conflict?.count],
  );
  const completed =
    queue?.items.filter((item) => item.status === 'done').length ?? 0;
  const unsent = queue && !running
    ? queue.items.filter((item) => item.status === 'pending').length
    : 0;
  const count = Number(repeats);
  const validCount = Number.isInteger(count) && count > 0 && count <= 60;
  const total = validCount ? selected.length * count : 0;
  let summary = '예약할 씬을 선택하세요.';
  if (!intervalValid) summary = '요청 간격은 0~3600초 사이의 정수로 입력하세요.';
  else if (!validCount) summary = '씬당 장수는 1~60 사이의 정수로 입력하세요.';
  else if (total > 60) summary = `총 ${total}장 · 한 번에 60장까지 예약할 수 있습니다.`;
  else if (total) summary = `${selected.length}개 씬 × ${count}장 · ${Number(intervalText)}초 간격`;
  const pendingLabel = reviewing ? '확인 대기' : labels.pending;
  let status = queue?.stopped ? '중지' : '준비';
  if (running) status = '실행 중';
  if (running && queue?.nextRequestAt) {
    const seconds = Math.max(
      0,
      Math.ceil((queue.nextRequestAt - Date.now()) / 1000),
    );
    status = `다음 생성 ${seconds}초 후`;
  }
  return (
    <section
      className="connected-queue"
      aria-label="선택 씬·실제 대기열"
      data-testid="connected-queue"
    >
      <div className="connected-queue-summary">
        <span data-testid="live-queue-progress" hidden={!queue && !running}>
          {completed} / {queue?.items.length ?? 0} · {status}
          {aiStarted && ' · AI 요청'}
          {unsent > 0 && ` · ${pendingLabel} ${unsent}건`}
        </span>
        {running && (
          <button type="button" data-testid="stop-live-queue" onClick={onStop}>
            중지
          </button>
        )}
        {queue?.items.some(
          (item) => item.status === 'pending' || item.status === 'failed',
        ) && (
          <button
            type="button"
            data-testid="clear-live-queue"
            disabled={disabled}
            onClick={onClear}
          >
            남은 예약 비우기
          </button>
        )}
      </div>
      {conflict && (
        <div
          role="group"
          aria-label="충돌 씬의 미전송 예약 제외"
          data-testid="queue-conflict"
        >
          <p>
            “{conflict.name}”의 미전송 {conflict.count}건만 제외합니다. 이미
            전송한 작업·저장 PNG·현재 입력은 유지됩니다.
          </p>
          <label>
            <input
              type="checkbox"
              data-testid="exclude-conflict-confirm"
              checked={excludeConfirmed}
              disabled={disabled}
              onChange={(event) => setExcludeConfirmed(event.target.checked)}
            />
            해당 씬의 미전송 작업만 제외하겠습니다.
          </label>
          <button
            type="button"
            data-testid="exclude-conflict-scene"
            disabled={disabled || !excludeConfirmed}
            onClick={onExclude}
          >
            미전송 {conflict.count}건 제외 (전송 없음)
          </button>
        </div>
      )}
      <div id="live-queue-details">
        <fieldset disabled={disabled}>
          <legend>
            예약할 씬
            <span role="status" data-testid="queue-selection-count">
              {scenes.length}개 중 {selected.length}개 선택
            </span>
          </legend>
          <div className="connected-queue-selection-actions">
            <button
              type="button"
              data-testid="select-all-queue-scenes"
              disabled={selected.length === scenes.length}
              onClick={() => onSelection(scenes.map((scene) => scene.id))}
            >
              전체 선택
            </button>
            <button
              type="button"
              data-testid="clear-queue-selection"
              disabled={selected.length === 0}
              onClick={() => onSelection([])}
            >
              전체 해제
            </button>
          </div>
          <div className="connected-queue-selection">
            {scenes.map((scene) => (
              <label key={scene.id}>
                <input
                  type="checkbox"
                  data-queue-scene={scene.id}
                  checked={selected.includes(scene.id)}
                  onChange={(event) =>
                    onSelection(
                      event.target.checked
                        ? [...selected, scene.id]
                        : selected.filter((id) => id !== scene.id),
                    )
                  }
                />
                {scene.name}
              </label>
            ))}
          </div>
          <div className="connected-queue-settings">
            <label htmlFor="live-repeats">
              씬당 장수
              <input
                id="live-repeats"
                type="number"
                min="1"
                max="60"
                aria-invalid={!validCount || total > 60}
                value={repeats}
                onChange={(event) => onRepeats(event.target.value)}
              />
            </label>
            <label htmlFor="live-interval">
              요청 간격 (초)
              <input
                id="live-interval"
                type="number"
                min="0"
                max="3600"
                step="1"
                aria-invalid={!intervalValid}
                value={intervalText}
                onChange={(event) => onIntervalChange(event.target.value)}
              />
            </label>
          </div>
          <div className="connected-queue-actions">
            <span role="status">{summary}</span>
            {intervalValid && Number(intervalText) <= 2 && (
              <small>짧은 간격에서는 요청 제한에 걸릴 수 있습니다.</small>
            )}
            {offline && <p id="offline-queue-hint">예약하려면 설정 → API 관리에서 온라인 모드로 전환하세요.</p>}
            <button
              type="button"
              data-testid="prepare-live-queue"
              aria-describedby={offline ? 'offline-queue-hint' : undefined}
              disabled={!canPrepare || !total || total > 60}
              onClick={onPrepare}
            >
              선택한 씬 {total > 0 && `${total}장 `}예약 검토
            </button>
            {unsent > 0 && !reviewing && (
              <button
                type="button"
                data-testid="resume-live-queue"
                disabled={!canPrepare}
                onClick={onResume}
              >
                남은 작업 계속
              </button>
            )}
          </div>
        </fieldset>
        {queue && (
          <ol className="connected-queue-items">
            {queue.items.map((item) => {
              const imageId = item.imageId;
              return (
                <li key={item.id} data-queue-status={item.status}>
                  {item.status === 'done' && imageId && hasResult(imageId) ? (
                    <button
                      type="button"
                      className="queue-result-scene"
                      data-queue-image={imageId}
                      aria-label={`${item.sceneName} · ${queueItemLabel(item)} · 시드 ${item.seed} 결과 보기`}
                      onClick={() => onResult(imageId)}
                    >
                      {item.sceneName}
                    </button>
                  ) : item.sceneName}
                  {' · '}{queueItemLabel(item)} · 시드 {item.seed} ·{' '}
                  {item.status === 'pending' ? pendingLabel : labels[item.status]}
                  {item.error?.mayHaveReachedServer && (
                    <span>서버 처리·사용량 소모 가능</span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
