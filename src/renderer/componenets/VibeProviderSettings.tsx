import { tx } from '../../interfaceLanguage';
/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isProvider,
  PROVIDERS,
  draftProviders,
  providerLabels,
} from '../../recipeAssistant';
import type { NaiAuthResult, NaiTokenStatus } from '../../naiAuth';
import { authErrorMessage } from '../auth/tokenInput';
import {
  forgetConnection,
  useConnectionHistory,
} from '../auth/connectionHistory';

import {
  extraFields,
  googleProvider,
  serviceTiers,
  vibeModels,
} from '../../vibeOptions';
import useCutRequest from '../generation/useCutRequest';
import VertexAccountFields, { readAccountFields } from './VertexAccountFields';

import { imageModels } from '../../vibeReview';
import { safeModel } from '../../vibeProfiles';
import useVibeModel from '../generation/useVibeModel';
import { ProfileBar, RateFields, CatalogStatus, ConnectionFields, useCatalog } from './VibeProfiles';
import { MonthlyUsage, Receipt } from './VibeUsage';

export { useVibeModel };

export function ModelFields({
  choice,
}: {
  choice: ReturnType<typeof useVibeModel>;
}) {
  const [custom, setCustom] = useState(false);
  const review = choice.purpose === 'review';
  const compatible = choice.provider === 'compatible';
  const catalog = useCatalog(choice);
  const builtIn = review && choice.provider !== 'compatible' ? imageModels[choice.provider] : vibeModels(choice.provider);
  const models = [...new Set([...builtIn, ...catalog.models.map(item => item.id)])];
  useEffect(() => setCustom(false), [choice.name, choice.provider]);
  const tiers = serviceTiers(choice.provider, choice.model);
  const tierLabels: Record<string, string> = {
    flex: tx('Flex · 저비용, 대기 가능'),
    fast: tx('Fast · 빠른 처리, 추가 요금'),
    priority: tx('Priority · 우선 처리, 추가 요금'),
  };
  let example = '{"max_completion_tokens":4096}';
  if (googleProvider(choice.provider))
    example = '{"generationConfig":{"topP":0.9}}';
  if (choice.provider === 'anthropic') example = '{"max_tokens":4096}';
  if (compatible) example = '{"temperature":0.7}';
  const manual = compatible ? !choice.options.fromCatalog : custom || !models.includes(choice.model);
  return <>
    <ProfileBar key={choice.name} choice={choice} />
    <div className="vibe-model-fields">
      <label className={compatible ? 'vp-wide' : undefined}>{review ? tx('검수 공급자') : tx('공급자')}<select
          value={choice.provider}
          onChange={(e) => {
            if (isProvider(e.target.value)) {
              setCustom(false);
              choice.changeProvider(e.target.value);
            }
          }}
        >
          {(review ? PROVIDERS : draftProviders).map((p) => (
            <option key={p} value={p}>
              {providerLabels[p]}
            </option>
          ))}
        </select>
      </label>
      {compatible && <>
        <ConnectionFields choice={choice} />
        {choice.connection?.auth === 'bearer' &&
          <KeyControls key={choice.connection.baseUrl} choice={choice} />}
        <CatalogStatus choice={choice} catalog={catalog} />
      </>}
      <label className={compatible && !manual ? 'vp-wide' : undefined}>{review ? tx('검수 모델') : tx('호출 모델')}<select
          data-testid="vibe-model"
          value={manual ? '' : choice.model}
          onChange={(e) => {
            setCustom(!e.target.value);
            if (e.target.value || compatible) choice.changeModel(e.target.value, true);
          }}
        >
          {compatible && !manual && !models.includes(choice.model) &&
            <option value={choice.model}>{tx('저장한 모델 · {0}', choice.model)}</option>}
          {models.map((id) => (
            <option key={id}>{id}</option>
          ))}
          <option value="">{tx('모델 ID 직접 입력')}</option>
        </select>
      </label>
      {manual && (
        <label>{tx('모델 ID')}<input
            data-testid="vibe-model-id"
            value={choice.model}
            maxLength={128}
            onChange={(e) => choice.changeModel(e.target.value)}
          />
        </label>
      )}
      {tiers.length > 0 && (
        <label className="vp-tier">{tx('처리 등급')}<select
            aria-label={tx('처리 등급')}
            value={choice.options.tier}
            onChange={(e) =>
              choice.changeOptions(e.target.value, choice.options.extraBody)
            }
          >
            <option value="">{tx('공급자 기본값')}</option>
            {tiers.map((t) => (
              <option key={t} value={t}>
                {tierLabels[t]}
              </option>
            ))}
          </select>
          {choice.options.tier && !choice.name && !choice.detached && (
            <small>{tx('이 공급자와 모델의 다음 요청에도 적용됩니다.')}</small>
          )}
        </label>
      )}
      {!compatible && <CatalogStatus choice={choice} catalog={catalog} />}
      <details className="vibe-extra-body">
        <summary>{tx('고급 설정 · 추가 요청값 (JSON)')}</summary>
        <label>{tx('요청 본문 옵션')}<textarea
            aria-label={tx('추가 요청값 JSON')}
            rows={3}
            maxLength={8192}
            spellCheck={false}
            placeholder={example}
            value={choice.options.extraBody}
            onChange={(e) =>
              choice.changeOptions(choice.options.tier, e.target.value)
            }
          />
        </label>
        <small>
          {googleProvider(choice.provider)
            ? tx('generationConfig 안에 입력')
            : tx('사용할 수 있는 필드')}{' '}
          · {extraFields(choice.provider).join(', ')}
        </small>
      </details>
      <RateFields choice={choice} />
      {choice.optionError && <p role="alert">{choice.optionError}</p>}
    </div>
  </>;
}

export function PaidKeyNotice() {
  return (
    <p id="gemini-billing-notice">
      <strong>{tx('결제가 활성화된 Google Cloud 프로젝트의 Gemini API 키 사용을 권장합니다.')}</strong>{' '}{tx('무료 이용 시 요청문과 응답이 Google 서비스 개선에 쓰이고 사람이 검토할 수 있습니다.')}</p>
  );
}

function ModelResponseCheck({
  choice,
}: {
  choice: ReturnType<typeof useVibeModel>;
}) {
  const { provider, model, options, optionError } = choice;
  const { run, cancel, pending, result, stopping } = useCutRequest();
  const history = useConnectionHistory(provider);
  return (
    <>
      <p data-testid="provider-connection-result">{history.label}</p>
      {pending ? (
        <button type="button" data-testid="cancel-vibe" disabled={stopping} onClick={cancel}>
          {stopping ? tx('중단 요청 중…') : tx('요청 취소')}
        </button>
      ) : (
        <button
          type="button"
          data-testid="probe-vibe"
          disabled={!!optionError || !safeModel(model, provider)}
          onClick={async () => {
            const reply = await run({
              provider,
              model,
              probe: true,
              rates: options.rates,
              tier: options.tier,
              extraBody: options.extraBody,
              style: '',
              characters: [],
              instruction: '한 컷. 맑은 하늘.',
            });
            if (reply && (reply.ok || reply.attempted))
              history.record(reply.ok, model);
          }}
        >{tx('모델 응답 확인 (API 1회)')}</button>
      )}
      <Receipt usage={result?.usage} />
      {(pending || result) && (
        <p role="status">
          {pending && tx('응답 대기 중…')}
          {result &&
            (result.ok
              ? tx('{0} · HTTP {1} 응답 확인{2}', result.responseModel ?? model, result.httpStatus, result.servedTier ? ` · ${result.servedTier}` : '')
              : result.message)}
        </p>
      )}
    </>
  );
}

function KeyControls({ choice }: { choice: ReturnType<typeof useVibeModel> }) {
  const { provider, model, options } = choice;
  const connection = choice.connection;
  const account = useRef<HTMLFormElement>(null);
  const client = window.electron.providerKeys;
  const key = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<NaiTokenStatus>();
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const update = useCallback(
    (result: NaiAuthResult) => {
      if (result.ok) setStatus(result.status);
      else
        setMessage(
          provider === 'vertexAccount' && result.code === 'INVALID_INPUT'
            ? tx('서비스 계정의 프로젝트 ID, 이메일, RSA 개인 키를 확인하세요.')
            : authErrorMessage(result.code),
        );
    },
    [provider],
  );
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const result = await client.status(provider, connection);
        if (alive) {
          update(result);
          if (result.ok) setRemember(result.status.storage === 'encrypted');
        }
      } catch {
        if (alive) setMessage(tx('키 상태를 읽지 못했습니다.'));
      } finally {
        if (alive) setBusy(false);
      }
    }
    load();
    return () => {
      alive = false;
    };
  }, [client, provider, update, connection?.baseUrl]);
  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch {
      setMessage(tx('요청을 처리하지 못했습니다.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset disabled={busy} data-testid="provider-key-settings">
      <legend>{tx('{0} 연결', providerLabels[provider])}</legend>
      {connection && <small className="vp-target">{tx('전송 주소 · {0}', connection.baseUrl)}</small>}
      {provider === 'gemini' && <PaidKeyNotice />}
      {provider === 'openrouter' && (
        <p>{tx('프롬프트를 학습에 사용하는 공급자를 제외하려면 OpenRouter 계정의 Privacy 설정에서 무료 모델과 유료 모델의 학습 허용을 각각 꺼 주세요.')}</p>
      )}
      {provider === 'vertex' && (
        <small>{tx('Vertex AI Express 모드에서 발급한 API 키를 입력하세요.')}</small>
      )}
      <p data-testid="provider-key-status">
        {status?.configured && <span aria-label={tx('등록된 키')}>•••••••• · </span>}
        {status
          ? {
              none: tx('등록된 키 없음'),
              encrypted: tx('기기에 암호화해 키 보관 중'),
              session: tx('이번 실행에만 키 보관 중'),
            }[status.storage]
          : tx('보관 상태 미확인')}
      </p>
      {status?.configured && (
        <button
          type="button"
          data-testid="provider-replace"
          onClick={() => {
            setReplacing(!replacing);
            setConfirm(false);
            setMessage('');
          }}
        >
          {replacing ? tx('교체 취소') : tx('키 교체')}
        </button>
      )}
      {(replacing || (status ? !status.configured : !busy && !!message)) && (
        <>
          {provider === 'vertexAccount' ? (
            <VertexAccountFields form={account} />
          ) : (
            <label>{tx('API 키')}<input
                type="password"
                ref={key}
                maxLength={4096}
                autoComplete="off"
              />
            </label>
          )}
          <label className="nai-choice">
            <input
              type="checkbox"
              disabled={!status?.secureStorageAvailable}
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />{tx('이 기기에 암호화해 보관')}</label>
          <button
            type="button"
            data-testid="provider-save"
            onClick={() =>
              act(async () => {
                const result = await client.set(
                  provider,
                  account.current
                    ? await readAccountFields(account.current)
                    : (key.current?.value.trim() ?? ''),
                  remember,
                  connection,
                );
                update(result);
                if (result.ok) {
                  forgetConnection(provider);
                  window.dispatchEvent(new Event('vibe-key-changed'));
                  setReplacing(false);
                  if (key.current) key.current.value = '';
                  account.current?.reset();
                  setMessage(tx('키를 보관했습니다.'));
                }
              })
            }
          >{tx('키 보관')}</button>
        </>
      )}
      {status?.configured && (
        <>
          <button
            type="button"
            data-testid="provider-delete"
            onClick={() => setConfirm(!confirm)}
          >
            {confirm ? tx('취소') : tx('키 삭제')}
          </button>
          {confirm && (
            <button
              type="button"
              data-testid="provider-confirm-delete"
              onClick={() =>
                act(async () => {
                  const reply = await client.clear(provider, connection);
                  update(reply);
                  if (reply.ok) {
                    forgetConnection(provider);
                    window.dispatchEvent(new Event('vibe-key-changed'));
                    setReplacing(false);
                    setRemember(false);
                  }
                  setConfirm(false);
                })
              }
            >{tx('삭제 확인')}</button>
          )}
          {!replacing && provider !== 'compatible' && (
            <ModelResponseCheck
              key={JSON.stringify([model, options])}
              choice={choice}
            />
          )}
        </>
      )}
      <p role="status">{busy ? tx('처리 중…') : message}</p>
    </fieldset>
  );
}
function ProviderPanel({ purpose }: { purpose: 'draft' | 'review' }) {
  const choice = useVibeModel(purpose);
  return <>
    <ModelFields choice={choice} />
    {choice.provider !== 'compatible' && <KeyControls key={choice.provider} choice={choice} />}
  </>;
}

export default function VibeProviderSettings({
  disabled,
}: {
  disabled: boolean;
}) {
  const [purpose, setPurpose] = useState<'draft' | 'review'>('draft');
  return (
    <details className="vibe-api-settings">
      <summary>{tx('바이브 에디터 API · 모델')}</summary>
      <fieldset disabled={disabled}>
        <div className="vr-switch">
          <button type="button" aria-pressed={purpose === 'draft'} onClick={() => setPurpose('draft')}>{tx('컷 초안')}</button>
          <button type="button" aria-pressed={purpose === 'review'} onClick={() => setPurpose('review')}>{tx('이미지 검수')}</button>
        </div>
        <ProviderPanel key={purpose} purpose={purpose} />
      </fieldset>
      <MonthlyUsage />
    </details>
  );
}
