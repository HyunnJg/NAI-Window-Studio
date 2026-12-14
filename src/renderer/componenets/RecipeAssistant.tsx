import { tx } from '../../interfaceLanguage';
/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import { useEffect, useRef, useState } from 'react';
import type { CutRequest, CutSuggestion } from '../../recipeAssistant';
import { modelId } from '../../workspaceCatalog';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import { recipeHasPlaceholder, reviseCut, type SceneRecipe } from '../generation/sceneRecipe';
import VibeCutPreview, { CutText } from './VibeCutPreview';
import { providerLabels, SHARED_INSTRUCTION_LIMIT, validModelId } from '../../recipeAssistant';
import { ModelFields, useVibeModel } from './VibeProviderSettings';
import useCutRequest from '../generation/useCutRequest';
import type { OpenVibeTools } from '../generation/workspaceTools';
import './NaiAuthSettings.css';

const sharedInstructionKey = 'vibe.sharedInstruction';

export default function RecipeAssistant({
  openTools,
  style,
  characters,
  recipe,
  repeats,
  scene,
  sceneLabel,
  onRevisePrompt,
  room,
  onApply,
  onClose,
  onSettings,
  disabled,
}: {
  openTools: OpenVibeTools;
  style: string;
  characters: { id: string; name: string }[];
  recipe: SceneRecipe;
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
  const choice = useVibeModel();
  const modal = useRef<HTMLDialogElement>(null);
  const followUpField = useRef<HTMLTextAreaElement>(null);
  const responseStatus = useRef<HTMLParagraphElement>(null);
  const [request, setRequest] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [plan, setPlan] = useState<CutSuggestion>();
  const [originalRecipe] = useState(recipe);
  const [selection, setSelection] = useState('');
  const [shared, setShared] = useState(() => localStorage.getItem(sharedInstructionKey) ?? '');
  const [storageError, setStorageError] = useState(false);
  const [requestedShared, setRequestedShared] = useState('');
  const [tools] = useState(openTools);
  const { run, cancel, reset, pending, result } = useCutRequest(tools.suggest);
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
    plan ? tx('초안 {0} · {1}', i + 1, rows[i].name)
      : tx('조합 {0} · {1}', i + 1, rows[i].name.trim() || tx('이름 없는 컷'));
  const index = rows.findIndex((_, i) => rowId(i) === selection);
  const editingScene = selection === 'scene-1';
  const row = rows[index];
  const local = !plan && row ? recipe.situations[index] : undefined;
  const target = editingScene
    ? { id: selection, name: '', setting: scene.draft.prompt, emotion: '' }
    : row && { id: selection, name: row.name, setting: row.setting, emotion: row.emotion };
  const input = {
    provider: choice.provider,
    model: choice.model,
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
  const missingEmotion = local?.cutMode && revision && !revision.emotion;
  const tooLong = !!target && (target.setting.length > 4096 || target.emotion.length > 4096);
  const changeTarget = (id: string) => {
    reset();
    setSelection(id);
    setFollowUp('');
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
  }, [choice.provider, choice.model, choice.options.tier, choice.options.extraBody, reset]);
  const suggest = async () => {
    const reply = await run(input);
    if (!reply?.ok || !tools.isCurrent()) return;
    if (!target) setPlan(reply.suggestion);
    setRequestedShared(shared.trim());
  };
  const applyRevision = () => {
    if (!target || !revision || !tools.isCurrent() || originalRecipe !== recipe) return;
    if (plan) {
      setPlan({ ...plan, cuts: reviseCut(plan.cuts, index, revision) });
      changeTarget('');
      return;
    }
    if (editingScene) onRevisePrompt(revision.setting);
    else onApply({ cuts: [revision], repeats: 0 }, index);
    onClose();
  };
  return (
    <dialog
      className="nai-auth vibe-editor"
      ref={modal}
      data-testid="recipe-assistant"
      aria-label={tx('바이브 에디터')}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2>{tx('바이브 에디터')}</h2>
        <button type="button" onClick={onClose}>
          {tx('닫기')}
        </button>
      </header>
      <fieldset disabled={pending || disabled}>
        <ModelFields
          choice={{
            ...choice,
            changeProvider: (p) => {
              reset();
              choice.changeProvider(p);
            },
            changeModel: (id) => {
              reset();
              choice.changeModel(id);
            },
          }}
        />
        <button type="button" onClick={onSettings}>
          {tx('API 키·연결 설정')}
        </button>
        <label>
          {tx('작업 대상')}
          <select
            data-testid="vibe-target"
            value={selection}
            onChange={(e) => changeTarget(e.target.value)}
          >
            <option value="">{tx('새 컷 초안 받기')}</option>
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
        {target ? (
          <label>
            {tx('이 컷만 수정')}
            <textarea
              ref={followUpField}
              data-testid="vibe-follow-up"
              rows={3}
              maxLength={4096}
              placeholder={tx('홍조만 빼고 시선을 피하게 해 줘.')}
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
            tooLong ||
            (selection ? !target : !room) ||
            !validModelId(choice.model, choice.provider)
          }
          onClick={suggest}
        >
          {target ? tx('수정안 받기') : tx('컷 초안 받기')}
        </button>
      </fieldset>
      {pending && (
        <button type="button" data-testid="cancel-vibe" onClick={cancel}>
          {tx('요청 취소')}
        </button>
      )}
      <p role="status" ref={responseStatus}>
        {!stale && pending && tx('응답 대기 중…')}
        {stale && tx('프로젝트가 변경되었습니다.')}
        {!stale &&
          !pending &&
          result &&
          (result.ok
            ? tx(
                '{0} · HTTP {1} 응답 완료 · {2}{3}',
                providerLabels[choice.provider],
                result.httpStatus,
                result.responseModel ?? choice.model,
                result.servedTier ? ` · ${result.servedTier}` : '',
              )
            : result.message)}
      </p>
      {!stale && (plan || revision) && requestedShared !== shared.trim() && (
        <p>{tx('변경한 공통 지침은 다음 컷 요청부터 적용됩니다.')}</p>
      )}
      {!stale && revision && (
        <section className="vibe-revision" data-testid="vibe-revision">
          <strong>
            {tx('수정안')} · {editingScene ? sceneLabel : rowLabel(index)}
          </strong>
          <CutText cut={revision} previous={target} model={model} mainPrompt={editingScene} />
          {missingEmotion && <p role="alert">{tx('예약할 컷의 문단을 입력하세요.')}</p>}
          <button type="button" onClick={reset}>
            {tx('응답 버리기')}
          </button>
          <button
            type="button"
            data-testid="apply-vibe-revision"
            disabled={disabled || pending || !!missingEmotion}
            onClick={applyRevision}
          >
            {plan
              ? tx('초안에 반영')
              : editingScene
                ? tx('씬 전체 프롬프트 교체')
                : tx('조합의 이 컷 교체')}
          </button>
        </section>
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
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                changeTarget('');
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
                onClose();
              }}
            >
              {tx('초안을 조합에 추가')}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
