import { tx } from '../../interfaceLanguage';
/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import { useEffect, useRef, useState } from 'react';
import type {
  CutRequest,
  CutScope,
  CutSuggestion,
  CutTarget,
  SuggestedCut,
} from '../../recipeAssistant';
import { modelId } from '../../workspaceCatalog';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import {
  recipeHasPlaceholder,
  recipeJobs,
  reviseCut,
  type RecipeScope,
  type SceneRecipe,
} from '../generation/sceneRecipe';
import useAnswerUndo from '../generation/useAnswerUndo';
import VibeRevision from './VibeRevision';
import VibeReview from './VibeReview';
import VibeCutPreview, { CutText } from './VibeCutPreview';
import { providerLabels, SHARED_INSTRUCTION_LIMIT } from '../../recipeAssistant';
import { safeModel } from '../../vibeProfiles';
import { Receipt } from './VibeUsage';
import { ModelFields, useVibeModel } from './VibeProviderSettings';
import useCutRequest from '../generation/useCutRequest';
import { acknowledgeRun, endMessage, previousRun } from '../generation/useVibeRun';
import VibeJournal from './VibeJournal';
import useVibeJournal from '../generation/useVibeJournal';
import { captureTurn, scopeNames, type VibeBranch } from '../generation/vibeJournal';
import type { OpenVibeTools } from '../generation/workspaceTools';
import './NaiAuthSettings.css';

const sharedInstructionKey = 'vibe.sharedInstruction';

export default function RecipeAssistant(props: {
  scenes: WorkspaceScene[];
  branch?: VibeBranch;
  onDismiss?: () => void;
  openTools: OpenVibeTools;
  style: string;
  characters: { id: string; name: string }[];
  recipe: SceneRecipe;
  scope?: RecipeScope;
  repeats?: number;
  scene: WorkspaceScene;
  sceneLabel: string;
  onRevisePrompt: (prompt: string) => void;
  room: number;
  onApply: (plan: CutSuggestion, index?: number) => void;
  onClose: () => void;
  onSettings: () => void;
  disabled: boolean;
}) {
  const { openTools,style,characters,recipe,scope,repeats,scene,sceneLabel,onRevisePrompt,room,
    onApply,onClose,onSettings,disabled,scenes,branch,onDismiss } = props;
  const seed = branch?.source;
  const cutSeed = seed && !seed.review ? seed : undefined;
  const needsTarget = !!cutSeed?.target && cutSeed.outcome !== 'suggested' && !branch?.target;
  const choice = useVibeModel('draft', branch && (cutSeed ? branch.profile : true));
  const reviewChoice = useVibeModel('review', branch && (seed?.review ? branch.profile : true));
  const [child,setChild] = useState<VibeBranch>();
  const [refresh,setRefresh] = useState(0);
  const [reviewBusy,setReviewBusy] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const followUpField = useRef<HTMLTextAreaElement>(null);
  const responseStatus = useRef<HTMLParagraphElement>(null);
  const [request, setRequest] = useState(!branch?.target && !needsTarget ? cutSeed?.instruction ?? '' : '');
  const [followUp, setFollowUp] = useState(branch?.target ? cutSeed?.instruction ?? '' : '');
  const [plan, setPlan] = useState<CutSuggestion | undefined>(branch?.draft ??
    (cutSeed && !cutSeed.target ? cutSeed.suggestion : undefined));
  const drafts = useAnswerUndo(plan);
  const [editable, setEditable] = useState<CutScope>(branch?.target?.editable ?? 'emotion');
  const [originalRecipe] = useState(recipe);
  const [selection, setSelection] = useState(branch?.target?.id ?? '');
  const [shared, setShared] = useState(() => localStorage.getItem(sharedInstructionKey) ?? '');
  const [storageError, setStorageError] = useState(false);
  const [requestedShared, setRequestedShared] = useState('');
  const [tools] = useState(openTools);
  const [reviewing, setReviewing] = useState(!!seed?.review);
  const log = useVibeJournal(tools,branch?.turns);
  const { run, cancel, reset, pending, result, stopping } = useCutRequest(tools.suggest,log.id);
  const [interrupted,dismiss] = useState(() => !branch && log.id ? previousRun(log.id) : undefined);
  useEffect(() => {
    if (result) responseStatus.current?.scrollIntoView({ block: 'center' });
  }, [result]);
  const editShared = (text: string) => {
    setShared(text);
    try {
      if (text.trim()) localStorage.setItem(sharedInstructionKey, text);
      else localStorage.removeItem(sharedInstructionKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  };
  const stale = !disabled && (!tools.isCurrent() || originalRecipe !== recipe);
  const model = modelId(scene.draft);
  const rows = plan?.cuts ?? (recipeHasPlaceholder(recipe.situations) ? [] : recipe.situations);
  const rowId = (i: number) => (plan ? 'draft-' : 'recipe-') + (i + 1);
  const summaryRepeats = plan?.repeats || repeats;
  const rowLabel = (i: number) =>
    plan
      ? tx('초안 {0} · {1}', i + 1, rows[i].name)
      : tx('조합 {0} · {1}', i + 1, rows[i].name.trim() || tx('이름 없는 컷'));
  const index = rows.findIndex((_, i) => rowId(i) === selection);
  const editingScene = selection === 'scene-1';
  const row = rows[index];
  const local = !plan && row ? recipe.situations[index] : undefined;
  const target: CutTarget | undefined = editingScene
    ? { id: selection, name: '', setting: scene.draft.prompt, emotion: '', editable: 'setting' }
    : row && { id: selection, name: row.name, setting: row.setting, emotion: row.emotion, editable };
  const input = {
    provider: choice.provider,
    connection: choice.connection,
    model: choice.model,
    rates: choice.options.rates,
    tier: choice.options.tier,
    extraBody: choice.options.extraBody,
    instruction: (target ? followUp : request).trim(),
    sharedInstruction: shared.trim() || undefined,
    style,
    characters: characters
      .filter((c) => !local?.characterId || local.characterId === c.id)
      .map((c) => c.name),
    target,
  } satisfies CutRequest;
  const revision = target && result?.ok ? result.suggestion.cuts[0] : undefined;
  const affected =
    !revision || editingScene
      ? 0
      : plan
        ? Math.max(recipe.characterIds.length, 1)
        : recipeJobs(recipe, scope).filter((job) => job.index === index).length;
  const impact = editingScene
    ? tx('현재 씬 · 단일 생성 1장. 조합의 기준으로 쓰면 다른 컷에도 반영됩니다.')
    : !affected
      ? tx('현재 예약 범위에서 제외된 컷 · 0장')
      : summaryRepeats
        ? tx('영향 범위 · {0}씬 × {1}장 = {2}장', affected, summaryRepeats, affected * summaryRepeats)
        : tx('씬마다 1~60 사이의 정수를 입력하세요.');
  const tooLong = !!target && (target.setting.length > 4096 || target.emotion.length > 4096);
  const changeTarget = (id: string) => {
    reset();
    setSelection(id);
    setEditable(needsTarget && cutSeed?.target ? cutSeed.target.editable : 'emotion');
    setFollowUp(needsTarget && cutSeed ? cutSeed.instruction : '');
  };
  useEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  useEffect(() => {
    reset();
  }, [choice.name, choice.provider, choice.model, choice.options.tier, choice.options.extraBody,
    choice.connection?.baseUrl, choice.connection?.format, choice.connection?.auth, reset]);
  const suggest = async () => {
    const reply = await run(input);
    if (reply && tools.isCurrent()) {
      const end = reply.ok ? undefined : reply.end;
      const entry = await captureTurn(scene,choice.options,input.instruction,
        reply.ok ? 'suggested' : end === 'unsent' || end === 'stopped' ? 'cancelled' : 'failed',target);
      log.record({ ...entry, end, suggestion:reply.ok ? reply.suggestion : undefined });
    }
    if (!reply?.ok || !tools.isCurrent()) return;
    if (!target) {
      if (plan) drafts.remember({ before: plan, after: reply.suggestion });
      setPlan(reply.suggestion);
    }
    setRequestedShared(shared.trim());
  };
  const applyRevision = (accepted: SuggestedCut) => {
    if (!target || !revision || !tools.isCurrent() || originalRecipe !== recipe || disabled || pending)
      return;
    if (plan) {
      const next = { ...plan, cuts: reviseCut(plan.cuts, index, accepted) };
      if (result?.ok) {
        log.mark(result.suggestion,'edited');
        const turn = log.link.get(result.suggestion);
        if (turn) log.link.set(next,turn);
      }
      drafts.remember({ before: plan, after: next });
      setPlan(next);
      changeTarget('');
      return;
    }
    if (editingScene) onRevisePrompt(accepted.setting);
    else onApply({ cuts: [accepted], repeats: 0 }, index);
    if (result?.ok) log.mark(result.suggestion,'applied');
    onClose();
  };
  return (
    <dialog
      className={'nai-auth vibe-editor' + (reviewing ? ' reviewing' : '')}
      ref={modal}
      data-testid="recipe-assistant"
      aria-label={tx('바이브 에디터')}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        (onDismiss ?? onClose)();
      }}
    >
      <header>
        <h2>{branch ? tx('분기한 임시 대화') : tx('바이브 에디터')}</h2>
        <button type="button" onClick={onDismiss ?? onClose}>
          {tx('닫기')}
        </button>
      </header>
      {interrupted && <div className="vj-branch" role="alert" data-testid="vibe-interrupted">
        <strong>{interrupted.startsWith('review:') ? tx('이미지 검수') :
          interrupted.startsWith('revision:') ? tx('수정안') : tx('컷 초안')} · {endMessage('unknown')}</strong>
        <button type="button" onClick={() => {
          if (log.id) acknowledgeRun(log.id,interrupted);
          dismiss(undefined);
        }}>{tx('확인')}</button>
      </div>}
      {branch && <div className="vj-branch" role="note">
        {seed && seed.outcome !== 'suggested' && <>
          <strong>{tx('이 단계만 다시 검토')} · {tx('기존 승인과 예약은 사용하지 않습니다.')}</strong>
          <span>{tx('이전')} · {seed.sceneName.trim() || tx('이름 없는 씬')} · {seed.model.model}
            {seed.target && ' · ' + seed.target.id}{seed.review && ' · ' + seed.review.sources.map(s=>s.number).join(', ')}</span>
          <span>{tx('현재')} · {sceneLabel} · {seed.review ? reviewChoice.model : choice.model}
            {target && ' · ' + target.id}</span>
          <details><summary>{tx('이전 요청')}</summary>{seed.instruction}</details>
        </>}
        {tx('기존 대화와 초안은 그대로입니다. 전송할 내용과 모델을 다시 확인하세요.')}
        {branch.mismatch && <strong>{tx('원본 또는 모델 설정이 달라졌습니다. 일치하지 않는 자료와 추가 옵션은 복원하지 않습니다.')}</strong>}
        {needsTarget && !target && <strong>{tx('원본이 달라졌습니다. 수정할 대상을 다시 선택하세요.')}</strong>}
        {!needsTarget && seed?.target && !branch.target && <strong>{tx('원래 대상을 찾지 못해 요청문만 열었습니다.')}</strong>}
      </div>}
      <VibeJournal log={log} tools={tools} scene={scene} scenes={scenes} rows={recipe.situations}
        draft={choice.options} review={reviewChoice.options}
        disabled={stale || pending || disabled || reviewBusy} refresh={refresh} openBranch={branch ? undefined : setChild} />
      {child && <RecipeAssistant {...props} branch={child} onDismiss={() => {
        setChild(undefined);
        setRefresh(n => n + 1);
        if (!storageError) setShared(localStorage.getItem(sharedInstructionKey) ?? '');
      }} />}
      <div className="vr-switch">
        <button type="button" aria-pressed={!reviewing} disabled={reviewBusy} onClick={() => setReviewing(false)}>{tx('컷 초안')}</button>
        <button type="button" data-testid="vibe-review" aria-pressed={reviewing}
          disabled={pending || disabled || stale} onClick={() => setReviewing(true)}>{tx('이미지 검수')}</button>
      </div>
      {reviewing ? (disabled || stale
        ? <p role="alert">{tx('프로젝트가 변경되었습니다.')}</p>
        : <VibeReview choice={reviewChoice} tools={tools} onSettings={onSettings} branch={branch} scene={scene}
            log={log} onBusy={setReviewBusy} />) : <>
      <fieldset disabled={pending || disabled}>
        <ModelFields
          choice={{
            ...choice,
            changeProvider: (p) => {
              reset();
              choice.changeProvider(p);
            },
            changeModel: (id, fromCatalog) => {
              reset();
              choice.changeModel(id, fromCatalog);
            },
          }}
        />
        {choice.provider !== 'compatible' && <button type="button" onClick={onSettings}>
          {tx('API 키·연결 설정')}
        </button>}
        <label>
          {tx('작업 대상')}
          <select
            data-testid="vibe-target"
            value={selection}
            onChange={(e) => changeTarget(e.target.value)}
          >
            <option value="">{needsTarget ? tx('작업 대상') : tx('새 컷 초안 받기')}</option>
            {rows.map((_, i) => (
              <option key={rowId(i)} value={rowId(i)}>
                {rowLabel(i)}
              </option>
            ))}
            {!plan && (
              <option value="scene-1">
                {tx('씬 전체 프롬프트')} · {sceneLabel}
              </option>
            )}
          </select>
        </label>
        {target && !editingScene && (
          <label>
            {tx('바꿀 항목')}
            <select
              data-testid="vibe-scope"
              value={editable}
              onChange={(e) => {
                reset();
                setEditable(e.target.value as CutScope);
              }}
            >
              <option value="emotion">{tx(scopeNames.emotion)}</option>
              <option value="setting">{tx(scopeNames.setting)}</option>
              <option value="both">{tx(scopeNames.both)}</option>
            </select>
          </label>
        )}
        {target && (
          <small>
            {tx(
              '프리셋 원본·UC·참조·시드는 유지됩니다. 한 칸에 섞인 화풍·외형·복장은 수정 전후를 확인하세요.',
            )}
          </small>
        )}
        {target ? (
          <label>
            {tx('이 컷만 수정')}
            <textarea
              ref={followUpField}
              data-testid="vibe-follow-up"
              rows={3}
              maxLength={4096}
              placeholder={
                editingScene || editable === 'setting'
                  ? tx('낮 장면을 해질녘으로 바꿔 줘.')
                  : tx('홍조만 빼고 시선을 피하게 해 줘.')
              }
              value={followUp}
              onChange={(e) => {
                reset();
                setFollowUp(e.target.value);
              }}
            />
          </label>
        ) : (
          <label>
            {tx('컷 요청문')}
            <textarea
              data-testid="cut-instruction"
              disabled={needsTarget}
              rows={4}
              maxLength={4096}
              value={request}
              placeholder={tx(
                '알현 직전의 긴장, 알현 중의 미소, 끝난 뒤 안도. 마지막만 클로즈업. 각 2장.',
              )}
              onChange={(e) => {
                reset();
                setRequest(e.target.value);
              }}
            />
          </label>
        )}
        <details className="vibe-shared-instruction">
          <summary>
            {tx('공통 작업 지침')}
            {shared.trim() && tx(' · 적용 중')}
          </summary>
          <label>
            {tx('모든 공급자의 컷 초안에 함께 보낼 지침')}
            <textarea
              data-testid="vibe-shared-instruction"
              rows={3}
              maxLength={SHARED_INSTRUCTION_LIMIT}
              placeholder={tx('예: 모든 컷에서 인물의 얼굴과 복장을 유지해 주세요.')}
              value={shared}
              onChange={(e) => editShared(e.target.value)}
            />
          </label>
          <small>{tx('이 프로필에 자동 저장됩니다.')}</small>
          <button type="button" disabled={!shared} onClick={() => editShared('')}>
            {tx('지침 비우기')}
          </button>
        </details>
        {storageError && (
          <p role="alert">
            {tx('공통 지침을 저장하지 못했습니다. 현재 입력은 이번 요청에 적용됩니다.')}
          </p>
        )}
        <VibeCutPreview request={input} />
        {choice.connection && <small className="vp-target">{tx('전송 주소 · {0}', choice.connection.baseUrl)}</small>}
        <small>
          {target
            ? tx(
                '{0}에 선택한 대상과 수정 요청을 보냅니다. API 이용료가 발생할 수 있습니다.',
                providerLabels[choice.provider],
              )
            : tx(
                '{0}에 컷 요청문{1}과 선택한 프리셋 이름을 보냅니다. API 이용료가 발생할 수 있습니다.',
                providerLabels[choice.provider],
                shared.trim() ? tx(', 공통 지침') : '',
              )}
        </small>
        {tooLong && <small role="alert">{tx('수정할 문단을 4096자 이내로 줄여 주세요.')}</small>}
        <button
          type="button"
          data-testid="request-vibe"
          disabled={
            !!choice.optionError ||
            stale ||
            !input.instruction ||
            (needsTarget && !target) ||
            tooLong ||
            (selection ? !target : !room) ||
            !safeModel(choice.model, choice.provider)
          }
          onClick={suggest}
        >
          {target ? tx('수정안 받기') : tx('컷 초안 받기')}
        </button>
      </fieldset>
      {pending && (
        <button type="button" data-testid="cancel-vibe" disabled={stopping} onClick={cancel}>
          {stopping ? tx('중단 요청 중…') : tx('{0} 중단',target ? row ? rowLabel(index) : sceneLabel : tx('컷 초안'))}
        </button>
      )}
      <p role="status" ref={responseStatus}>
        {!stale && pending && <>{target ? tx('수정안') : tx('컷 초안')} · 0/1 · {stopping ? tx('중단 요청 중…') : tx('응답 대기 중…')}</>}
        {stale && tx('프로젝트가 변경되었습니다.')}
        {!stale &&
          !pending &&
          result &&
          (result.ok
            ? (result.finishedFirst ? tx('중단보다 먼저 완료') + ' · ' : '') + '1/1 · ' + tx(
                '{0} · HTTP {1} 응답 완료{2}',
                providerLabels[choice.provider],
                result.httpStatus,
                result.servedTier ? ` · ${result.servedTier}` : '',
              )
            : result.end ? endMessage(result.end) : result.message)}
      </p>
      {!stale && <Receipt usage={result?.usage} />}
      {!stale && (plan || revision) && requestedShared !== shared.trim() && (
        <p>{tx('변경한 공통 지침은 다음 컷 요청부터 적용됩니다.')}</p>
      )}
      {!stale && target && revision && (
        <VibeRevision
          key={result?.requestId}
          target={target}
          proposal={revision}
          model={model}
          impact={impact}
          title={editingScene ? sceneLabel : rowLabel(index)}
          requireEmotion={!!local?.cutMode}
          disabled={disabled || pending}
          action={
            plan
              ? tx('초안에 반영')
              : editingScene
                ? tx('씬 전체 프롬프트 교체')
                : tx('조합의 이 컷 교체')
          }
          onApply={applyRevision}
          onDiscard={() => { if (result?.ok) log.mark(result.suggestion,'discarded'); reset(); }}
        />
      )}
      {!stale && plan && (
        <>
          <ol>
            {plan.cuts.map((cut, i) => (
              <li key={rowId(i)} aria-current={index === i}>
                <button
                  type="button"
                  disabled={disabled || pending}
                  aria-label={rowLabel(i) + ' · ' + tx('이 컷만 수정')}
                  onClick={() => {
                    if (index !== i) changeTarget(rowId(i));
                    requestAnimationFrame(() => followUpField.current?.focus());
                  }}
                >
                  {tx('이 컷만 수정')}
                </button>
                <strong>{cut.name}</strong> <CutText cut={cut} model={model} />
              </li>
            ))}
          </ol>
          <p>
            {summaryRepeats
              ? tx('{0}컷 × {1}장', plan.cuts.length, summaryRepeats)
              : tx('현재 반복 수 유지')}
            {plan.cuts.length > room && tx(' · 남은 자리 {0}개 초과', room)}
          </p>
          <div className="nai-actions">
            {drafts.latest && (
              <button
                type="button"
                data-testid="undo-vibe-draft"
                disabled={disabled || pending || !!revision}
                onClick={() =>
                  drafts.undo(({ before }) => {
                    log.mark(plan,'undone');
                    setPlan(before);
                    changeTarget('');
                  })
                }
              >
                {tx('마지막 답변 되돌리기')}
              </button>
            )}
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                changeTarget('');
                log.mark(plan,'discarded');
                setPlan(undefined);
              }}
            >
              {tx('초안 버리기')}
            </button>
            <button
              data-testid="apply-vibe"
              type="button"
              disabled={disabled || pending || !!revision || plan.cuts.length > room}
              onClick={() => {
                if (!tools.isCurrent() || originalRecipe !== recipe) return;
                onApply(plan);
                log.mark(plan,'applied');
                onClose();
              }}
            >
              {tx('초안을 조합에 추가')}
            </button>
          </div>
        </>
      )}
      </>}
    </dialog>
  );
}
