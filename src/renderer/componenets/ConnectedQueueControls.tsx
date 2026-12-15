import { tx } from '../../interfaceLanguage';
import { queueItemLabel } from '../generation/generationPresentation';
/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import { useState, useEffect } from 'react';
import type { GenerationQueueState } from '../../workspaceGeneration';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import type { OpenShotPreview } from '../generation/shotPreview';

interface Props {
  onPreview: OpenShotPreview;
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
  retrying: boolean;
  retake: boolean;
  running: boolean;
  stopping: boolean;
  onRetry: (id:string) => void;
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
  get pending() { return tx('미전송'); },
  get preparing() { return tx('준비 중'); },
  get running() { return tx('생성 중'); },
  done: '✓',
  get failed() { return tx('실패'); },
  get 'result-pending'() { return tx('결과 저장 필요'); },
  get skipped() { return tx('제외'); },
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
  retrying,
  retake,
  running,
  stopping,
  onRetry,
  onSelection,
  onRepeats,
  onPreview,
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
  let summary = tx('예약할 씬을 선택하세요.');
  if (!intervalValid) summary = tx('요청 간격은 0~3600초 사이의 정수로 입력하세요.');
  else if (!validCount) summary = tx('씬당 장수는 1~60 사이의 정수로 입력하세요.');
  else if (total > 60) summary = tx('총 {0}장 · 한 번에 60장까지 예약할 수 있습니다.', total);
  else if (total) summary = tx('{0}개 씬 × {1}장 · {2}초 간격', selected.length, count, Number(intervalText));
  const pendingLabel = reviewing && !retrying ? tx('확인 대기') : labels.pending;
  const current = queue?.items.find(i=>i.status === 'preparing' || i.status === 'running');
  const failed = queue?.items.find(i=>i.id === queue.stoppedItemId)?.error;
  let status = queue?.stopped ? tx('중지') : tx('준비');
  if (failed) status = failed.pendingResult ? labels['result-pending'] :
    failed.mayHaveReachedServer && !failed.httpStatus ? tx('결과 미확인') : labels.failed;
  else if (queue?.items.length && queue.items.every(i=>i.status === 'done' || i.status === 'skipped')) status=tx('완료');
  if (reviewing) status=retrying ? tx('이 컷만 다시 검토') : tx('예약 검토');
  if (running) status = tx('실행 중');
  if (running && queue?.nextRequestAt) {
    const seconds = Math.max(
      0,
      Math.ceil((queue.nextRequestAt - Date.now()) / 1000),
    );
    status = tx('다음 생성 {0}초 후', seconds);
  }
  return (
    <section
      className="connected-queue"
      aria-label={tx('선택 씬·실제 대기열')}
      data-testid="connected-queue"
    >
      <div className="connected-queue-summary">
        <span data-testid="live-queue-progress" hidden={!queue && !running}>
          {retake && tx('보충 촬영') + ' · '}{completed} / {queue?.items.length ?? 0} · {stopping ? tx('중단 요청 중…') : status}
          {running && current && ' · ' + current.sceneName + ' · ' + queueItemLabel(current)}
          {aiStarted && tx(' · AI 요청')}
          {unsent > 0 && tx(' · {0} {1}건', pendingLabel, unsent)}
        </span>
        {running && (
          <button type="button" data-testid="stop-live-queue" disabled={stopping} onClick={onStop}>{tx('중지')}</button>
        )}
        {queue?.items.some(
          (item) => item.status === 'pending' || item.status === 'failed',
        ) && (
          <button
            type="button"
            data-testid="clear-live-queue"
            disabled={disabled}
            onClick={onClear}
          >{tx('남은 예약 비우기')}</button>
        )}
      </div>
      {conflict && (
        <div
          role="group"
          aria-label={tx('충돌 씬의 미전송 예약 제외')}
          data-testid="queue-conflict"
        >
          <p>{tx('“{0}”의 미전송 {1}건만 제외합니다. 이미 전송한 작업·저장 PNG·현재 입력은 유지됩니다.', conflict.name, conflict.count)}</p>
          <label>
            <input
              type="checkbox"
              data-testid="exclude-conflict-confirm"
              checked={excludeConfirmed}
              disabled={disabled}
              onChange={(event) => setExcludeConfirmed(event.target.checked)}
            />{tx('해당 씬의 미전송 작업만 제외하겠습니다.')}</label>
          <button
            type="button"
            data-testid="exclude-conflict-scene"
            disabled={disabled || !excludeConfirmed}
            onClick={onExclude}
          >{tx('미전송 {0}건 제외 (전송 없음)', conflict.count)}</button>
        </div>
      )}
      <div id="live-queue-details">
        <fieldset disabled={disabled}>
          <legend>{tx('예약할 씬')}<span role="status" data-testid="queue-selection-count">{tx('{0}개 중 {1}개 선택', scenes.length, selected.length)}</span>
            <button type="button" className="shot-preview-open" data-testid="preview-queue"
              disabled={disabled || !total || total > 60}
              onClick={() => onPreview({ ids: selected }, count, onPrepare)}
            >{tx('미리보기')}</button>
          </legend>
          <div className="connected-queue-selection-actions">
            <button
              type="button"
              data-testid="select-all-queue-scenes"
              disabled={selected.length === scenes.length}
              onClick={() => onSelection(scenes.map((scene) => scene.id))}
            >{tx('전체 선택')}</button>
            <button
              type="button"
              data-testid="clear-queue-selection"
              disabled={selected.length === 0}
              onClick={() => onSelection([])}
            >{tx('전체 해제')}</button>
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
            <label htmlFor="live-repeats">{tx('씬당 장수')}<input
                id="live-repeats"
                type="number"
                min="1"
                max="60"
                aria-invalid={!validCount || total > 60}
                value={repeats}
                onChange={(event) => onRepeats(event.target.value)}
              />
            </label>
            <label htmlFor="live-interval">{tx('요청 간격 (초)')}<input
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
              <small>{tx('짧은 간격에서는 요청 제한에 걸릴 수 있습니다.')}</small>
            )}
            {offline && <p id="offline-queue-hint">{tx('예약하려면 설정 → API 관리에서 온라인 모드로 전환하세요.')}</p>}
            <button
              type="button"
              data-testid="prepare-live-queue"
              aria-describedby={offline ? 'offline-queue-hint' : undefined}
              disabled={!canPrepare || !total || total > 60}
              onClick={onPrepare}
            >
              {total > 0
                ? tx('선택한 씬 {0}장 예약 검토', total)
                : tx('선택한 씬 예약 검토')}
            </button>
            {unsent > 0 && !reviewing && (
              <button
                type="button"
                data-testid="resume-live-queue"
                disabled={!canPrepare}
                onClick={onResume}
              >{tx('남은 작업 계속')}</button>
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
                      aria-label={tx('{0} · {1} · 시드 {2} 결과 보기', item.sceneName, queueItemLabel(item), item.seed)}
                      onClick={() => onResult(imageId)}
                    >
                      {item.sceneName}
                    </button>
                  ) : item.sceneName}
                  {' · '}{tx('{0} · 시드 {1} ·', queueItemLabel(item), item.seed)}{' '}
                  {item.status === 'pending' ? pendingLabel : labels[item.status]}
                  {item.error?.mayHaveReachedServer && (
                    <span>{tx('서버 처리·사용량 소모 가능')}</span>
                  )}
                  {item.status === 'failed' && !running && !reviewing && (
                    <button type="button" disabled={disabled || !canPrepare || !scenes.some(s=>s.id===item.sceneId)}
                      data-testid="retry-failed-cut" onClick={() => onRetry(item.id)}>{tx('이 컷만 다시 검토')}</button>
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
