/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import { useEffect, useRef, useState } from 'react';
import type { CutSuggestion } from '../../recipeAssistant';
import { providerLabels, SHARED_INSTRUCTION_LIMIT, validModelId } from '../../recipeAssistant';
import { ModelFields, useVibeModel } from './VibeProviderSettings';
import useCutRequest from '../generation/useCutRequest';
import './NaiAuthSettings.css';

const sharedInstructionKey = 'vibe.sharedInstruction';

export default function RecipeAssistant({
  style,
  characters,
  room,
  onApply,
  onClose,
  onSettings,
  disabled,
}: {
  style: string;
  characters: string[];
  room: number;
  onApply: (plan: CutSuggestion) => void;
  onClose: () => void;
  onSettings: () => void;
  disabled: boolean;
}) {
  const choice = useVibeModel();
  const modal = useRef<HTMLDialogElement>(null);
  const [request, setRequest] = useState('');
  const [shared, setShared] = useState(() => localStorage.getItem(sharedInstructionKey) ?? '');
  const [storageError, setStorageError] = useState(false);
  const [requestedShared, setRequestedShared] = useState('');
  const { run, cancel, reset, pending, result } = useCutRequest();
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
  const plan = result?.ok ? result.suggestion : undefined;
  useEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  useEffect(() => {
    reset();
  }, [
    choice.provider,
    choice.model,
    choice.options.tier,
    choice.options.extraBody,
    reset,
  ]);
  const suggest = () => {
    setRequestedShared(shared.trim());
    return run({
      provider: choice.provider,
      model: choice.model,
      tier: choice.options.tier,
      extraBody: choice.options.extraBody,
      instruction: request.trim(),
      sharedInstruction: shared.trim() || undefined,
      style,
      characters,
    });
  };
  return (
    <dialog
      className="nai-auth vibe-editor"
      ref={modal}
      data-testid="recipe-assistant"
      aria-label="바이브 에디터"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2>바이브 에디터</h2>
        <button type="button" onClick={onClose}>
          닫기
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
          API 키·연결 설정
        </button>
        <label>
          컷 요청문
          <textarea
            data-testid="cut-instruction"
            rows={4}
            maxLength={4096}
            value={request}
            placeholder="알현 직전의 긴장, 알현 중의 미소, 끝난 뒤 안도. 마지막만 클로즈업. 각 2장."
            onChange={(e) => {
              reset();
              setRequest(e.target.value);
            }}
          />
        </label>
        <details className="vibe-shared-instruction">
          <summary>공통 작업 지침{shared.trim() && ' · 적용 중'}</summary>
          <label>
            모든 공급자의 컷 초안에 함께 보낼 지침
            <textarea
              data-testid="vibe-shared-instruction"
              rows={3}
              maxLength={SHARED_INSTRUCTION_LIMIT}
              placeholder="예: 모든 컷에서 인물의 얼굴과 복장을 유지해 주세요."
              value={shared}
              onChange={e => editShared(e.target.value)}
            />
          </label>
          <small>이 프로필에 자동 저장됩니다.</small>
          <button type="button" disabled={!shared} onClick={() => editShared('')}>지침 비우기</button>
        </details>
        {storageError && <p role="alert">공통 지침을 저장하지 못했습니다. 현재 입력은 이번 요청에 적용됩니다.</p>}
        <small>
          {providerLabels[choice.provider]}에 컷 요청문{shared.trim() && ', 공통 지침'}과 선택한 프리셋 이름을
          보냅니다. API 이용료가 발생할 수 있습니다.
        </small>
        <button
          type="button"
          data-testid="request-vibe"
          disabled={
            !!choice.optionError ||
            !request.trim() ||
            !room ||
            !validModelId(choice.model, choice.provider)
          }
          onClick={suggest}
        >
          컷 초안 받기
        </button>
      </fieldset>
      {pending && (
        <button type="button" data-testid="cancel-vibe" onClick={cancel}>
          요청 취소
        </button>
      )}
      <p role="status">
        {pending && '응답 대기 중…'}
        {result &&
          (result.ok
            ? `${providerLabels[choice.provider]} · HTTP ${result.httpStatus} 응답 완료 · ${result.responseModel ?? choice.model}${result.servedTier ? ` · ${result.servedTier}` : ''}`
            : result.message)}
      </p>
      {plan && (
        <>
          {requestedShared !== shared.trim() && <p>변경한 공통 지침은 다음 컷 요청부터 적용됩니다.</p>}
          <ol>
            {plan.cuts.map((cut, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <li key={`${i}:${cut.name}`}>
                <strong>{cut.name}</strong>{' '}
                {[cut.setting, cut.emotion].filter(Boolean).join(' · ')}
              </li>
            ))}
          </ol>
          <p>
            {plan.repeats ? `컷마다 ${plan.repeats}회` : '현재 반복 수 유지'}
            {plan.cuts.length > room && ` · 남은 자리 ${room}개 초과`}
          </p>
          <button type="button" onClick={reset}>
            응답 버리기
          </button>
          <button
            data-testid="apply-vibe"
            type="button"
            disabled={disabled || plan.cuts.length > room}
            onClick={() => {
              onApply(plan);
              onClose();
            }}
          >
            초안을 조합에 추가
          </button>
        </>
      )}
    </dialog>
  );
}
