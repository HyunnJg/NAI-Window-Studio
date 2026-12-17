import { tx } from '../../interfaceLanguage';
import type { GenerationClient, GenerationPlan } from '../../workspaceGeneration';
import type { ProjectClient } from '../../workspaceProject';
import { runtimeOptions } from '../runtime';
import ImageAnlasBalance from './ImageAnlasBalance';
import { samplingLabel } from '../../workspaceSampling';
import { REFERENCE_ROLES, REFERENCE_COST_NOTICE, REFERENCE_ANLAS } from '../../workspaceReference';
import {
  generationMessage,
  queueItemLabel,
  ANLAS_STEP_WARNING,
  requiresAnlasWarning,
} from '../generation/generationPresentation';
import { unwrap, type WorkspaceGenerationControls } from '../generation/useWorkspaceGeneration';

function referenceSummary(ref: NonNullable<GenerationPlan['reference']>) {
  const cards = [ref, ...ref.additional].map(
    (r) =>
      tx('{0} 강도 {1}{2}', REFERENCE_ROLES[r.role], r.strength, r.preferSameOutfit ? tx(', 같은 의상 우선') : ''),
  );
  return tx('참조 {0}장 ({1})', ref.count, cards.join(' / '));
}

interface Props {
  client: GenerationClient;
  projects: ProjectClient;
  generation: WorkspaceGenerationControls;
  onOpenAuth: () => void;
  singleConfirmation: React.Ref<HTMLElement>;
  queueConfirmation: React.Ref<HTMLElement>;
}

export default function WorkspaceRunFeedback({
  client, projects, generation, onOpenAuth, singleConfirmation, queueConfirmation,
}: Props) {
  const {
    generationEpoch, phase, singlePlan, queuePlan,
    sceneNames, discardConfirmed, setDiscardConfirmed, interruption, setInterruption,
    pending, setPending, storageStopped, setStorageStopped, active,
    setMessage, confirmHighSteps, retryResult, cancel, runQueue,
  } = generation;
  return (
    <div className="connected-feedback">
      {singlePlan && (
        <section
          ref={singleConfirmation}
          tabIndex={-1}
          className="connected-confirm"
          aria-label={tx('생성 사용량 확인')}
          data-testid="high-steps-confirm"
        >
          <h3>{tx('사용량 확인')}</h3>
          {!runtimeOptions.offline && window.electron?.naiAuth && (
            <ImageAnlasBalance key={singlePlan.ticket} client={window.electron.naiAuth} onOpenAuth={onOpenAuth} />
          )}
          {requiresAnlasWarning(singlePlan) && (
            <p>{tx(ANLAS_STEP_WARNING)}</p>
          )}
          {singlePlan.img2img && (
            <p>{tx('이미지 변형 · 강도 {0} · 노이즈', singlePlan.img2img.strength)}{' '}
              {singlePlan.img2img.noise}
            </p>
          )}
          {singlePlan.reference && (
            <p data-testid="single-reference-cost">{tx('{0} · 참조 추가분', referenceSummary(singlePlan.reference))}{' '}{tx('{0} Anlas. 총 차감액은 생성 설정에 따라 달라집니다. 이 세션에서는 참조 장수별로 처음 한 번 확인합니다.', singlePlan.reference.count * REFERENCE_ANLAS)}</p>
          )}
          <p>
            {singlePlan.model} · {singlePlan.width}×{singlePlan.height} ·{' '}
            {singlePlan.sampling && `${samplingLabel(singlePlan.sampling)} · `}{tx('{0}스텝 · 가이던스 {1} · 시드', singlePlan.steps, singlePlan.scale)}{' '}
            {singlePlan.seed}
            {singlePlan.transparentBackground && tx(' · 투명 배경')}
            {!!singlePlan.characters &&
              tx(' · 캐릭터 {0}명 · 자동 배치', singlePlan.characters)}
          </p>
          <button
            type="button"
            data-testid="send-high-steps"
            onClick={confirmHighSteps}
          >{tx('확인하고 생성')}</button>
          <button
            type="button"
            data-testid="cancel-high-steps"
            onClick={cancel}
          >{tx('취소·설정 변경')}</button>
        </section>
      )}
      {queuePlan && (
        <section
          ref={queueConfirmation}
          tabIndex={-1}
          className="connected-confirm"
          aria-label={tx('대기열 실행 전 확인')}
          data-testid="queue-confirm"
        >
          <h3>{tx('총 {0}회 요청 · 이미지 {1}장 · 간격 {2}초 · 한 번에 최대 60장', queuePlan.total, queuePlan.total, queuePlan.intervalSeconds)}</h3>
          {queuePlan.retry && <div role="note" data-testid="retry-summary">
            <strong>{tx('이 컷만 다시 검토')} · {queuePlan.retry.changes.length
              ? tx('변경된 입력 · {0}',queuePlan.retry.changes.join(', ')) : tx('입력 동일')}</strong>
            <p>{tx('이전')} · {queuePlan.retry.previous.sceneName} · {queuePlan.retry.previous.settings?.model} · {tx('시드 {0}',queuePlan.retry.previous.seed)}</p>
            <p>{tx('완료한 컷과 미전송 예약은 유지됩니다. 같은 요청으로도 요금이 다시 발생할 수 있습니다.')}</p>
          </div>}
          {!runtimeOptions.offline && window.electron?.naiAuth && (
            <ImageAnlasBalance key={queuePlan.ticket} client={window.electron.naiAuth} onOpenAuth={onOpenAuth} />
          )}
          {queuePlan.settings.map((settings) => (
            <p key={JSON.stringify(settings)}>
              {settings.model} · {settings.width}×{settings.height} ·{' '}{tx('{0}스텝 · 가이던스 {1}', settings.steps, settings.scale)}{settings.sampling && ` · ${samplingLabel(settings.sampling)}`}
              {settings.img2img &&
                tx(' · 변형 강도 {0} · 노이즈 {1}', settings.img2img.strength, settings.img2img.noise)}
              {settings.reference &&
                ` · ${referenceSummary(settings.reference)}`}
              {settings.transparentBackground && tx(' · 투명 배경')}
              {!!settings.characters &&
                tx(' · 캐릭터 {0}명 · 자동 배치', settings.characters)}
            </p>
          ))}
          {queuePlan.settings.some((settings) => settings.reference) && (
            <p data-testid="queue-reference-cost">{tx('이번 예약의 참조 추가분')}{' '}
              {queuePlan.items.reduce(
                (sum, item) =>
                  sum +
                  (item.settings?.reference?.count ?? 0) *
                    REFERENCE_ANLAS,
                0,
              )}{' '}
              Anlas. {REFERENCE_COST_NOTICE()}
            </p>
          )}
          {queuePlan.repeatsFixedSeed && (
            <p>{tx('고정 시드로 반복하는 씬은 조각·와일드카드도 매번 같은 선택을 사용합니다.')}</p>
          )}
          {queuePlan.settings.some(requiresAnlasWarning) && (
            <p data-testid="queue-anlas-warning">{tx(ANLAS_STEP_WARNING)}</p>
          )}
          <p>{tx('아래 씬과 시드로 실행합니다. 비용·Opus 사용량은 설정에 따라 달라집니다. 저장 결과는 새 앱에서 읽을 수 있는 형식으로 보관합니다.')}</p>
          <ol>
            {queuePlan.items.map((item) => (
              <li key={item.id}>{tx('{0} · {1} · 시드 {2}', item.sceneName, queueItemLabel(item), item.seed)}{item.settings?.img2img &&
                  tx(' · I2I 강도 {0}', item.settings.img2img.strength)}
                {!!item.settings?.characters &&
                  tx(' · 캐릭터 {0}명', item.settings.characters)}
              </li>
            ))}
          </ol>
          <button
            type="button"
            data-testid="send-live-queue"
            onClick={() => void runQueue()}
          >{tx('확인한 {0}회 실행', queuePlan.total)}</button>
          {!queuePlan.retry && <p>{tx('예약을 변경해도 미전송 목록은 남습니다. 새 예약을 검토하면 새 목록으로 바뀝니다.')}</p>}
          <button type="button" onClick={cancel}>{tx('취소·예약 변경')}</button>
        </section>
      )}
      {interruption && (
        <section role="alert">
          <p>{tx('{0} 재시작 후 자동으로 재전송한 요청은 없습니다. 이전 요청이 처리됐을 수 있습니다. 같은 컷을 다시 생성하면 Anlas가 추가로 들 수 있으니 잔액을 확인한 뒤 결정하세요.', interruption)}</p>
          <button
            type="button"
            disabled={!!phase || active}
            onClick={async () => {
              try {
                unwrap(await client.discardPending());
                setInterruption(undefined);
              } catch (error) {
                setMessage(generationMessage(error, sceneNames.current));
              }
            }}
          >{tx('이전 요청 기록 지우기')}</button>
        </section>
      )}
      {pending && (
        <section role="alert">
          <p>{tx('저장하지 못한 이미지가 있습니다. 창을 닫기 전에 저장해 주세요.')}</p>
          <button
            type="button"
            data-testid="retry-result-save"
            disabled={!!phase || active}
            onClick={() => retryResult()}
          >{tx('이미지 다시 저장')}</button>
          <button
            type="button"
            data-testid="save-result-new-project"
            disabled={!!phase || active}
            onClick={() => retryResult(true)}
          >{tx('새 프로젝트에 저장')}</button>
          {storageStopped && (
            <button
              type="button"
              disabled={!!phase || active}
              onClick={async () => {
                try {
                  const restarted = await projects.restartStorage();
                  if (!restarted.ok) throw restarted;
                  setStorageStopped(false);
                  setMessage(tx('이미지 저장을 다시 선택해 주세요.'));
                } catch {
                  setMessage(
                    tx('저장 기능을 복구하지 못했습니다. PNG는 아직 메모리에 있습니다.'),
                  );
                }
              }}
            >{tx('저장 기능 다시 시작')}</button>
          )}
          <label htmlFor="discard-pending-result">
            <input
              id="discard-pending-result"
              type="checkbox"
              checked={discardConfirmed}
              onChange={(e) => setDiscardConfirmed(e.target.checked)}
            />{tx('저장하지 않은 이미지를 버립니다.')}</label>
          <button
            type="button"
            disabled={!!phase || active || !discardConfirmed}
            onClick={async () => {
              try {
                generationEpoch.current += 1;
                unwrap(await client.discardPending());
                setPending(false);
                setMessage('');
              } catch (error) {
                setMessage(generationMessage(error, sceneNames.current));
              } finally {
                generationEpoch.current += 1;
              }
            }}
          >{tx('미저장 결과 버리기')}</button>
        </section>
      )}
    </div>
  );
}
