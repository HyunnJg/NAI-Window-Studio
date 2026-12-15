import { useLayoutEffect, useRef, useState } from 'react';
import { tx } from '../../interfaceLanguage';
import { profileOf, safeModel, type CatalogModel, type CatalogReply } from '../../vibeProfiles';
import type useVibeModel from '../generation/useVibeModel';
import { ollamaBase, studioBase, type CompatibleConnection } from '../../vibeConnection';
import './VibeProfiles.css';

type Choice = ReturnType<typeof useVibeModel>;

export function ProfileBar({ choice }: { choice: Choice }) {
  const { list, name, provider, model, options } = choice;
  const [label, setLabel] = useState(name);
  const [confirm, setConfirm] = useState(false);
  const id = label.trim();
  const current = list.find(item => item.name === name);
  const changed = current && (choice.optionError || JSON.stringify(current) !== JSON.stringify(profileOf(options)));
  const duplicate = id !== name && list.some(p => p.name === id);
  return <div className="vp-controls">
    <label>{tx('API 프로필')}
      <select data-testid="profile-select" value={name} onChange={e => choice.activate(e.target.value)}>
        <option value="">{choice.detached ? tx('이 초안에서만 사용') : tx('기본 설정 · 자동 저장')}</option>
        {list.map(p => <option key={p.name}>{p.name}</option>)}
      </select>
    </label>
    {!choice.detached && <details>
      <summary>{changed ? tx('변경 저장') : tx('프로필 관리')}</summary>
      <label>{tx('프로필 이름')}
        <input data-testid="profile-name" value={label} maxLength={48}
          placeholder={choice.purpose === 'review' ? tx('이미지 검수') : tx('빠른 초안')}
          onChange={e => {setConfirm(false); setLabel(e.target.value);}} />
      </label>
      <button type="button" data-testid="profile-save"
        disabled={!id || duplicate || !!choice.optionError || !safeModel(model, provider)}
        onClick={() => { choice.save(id); setConfirm(false); }}>
        {id && id === name ? tx('변경 저장') : tx('새 프로필로 저장')}
      </button>
      {duplicate && <small role="alert">{tx('이미 사용 중인 이름입니다.')}</small>}
      {name && <button type="button" onClick={() => confirm ? choice.remove() : setConfirm(true)}
        onBlur={() => setConfirm(false)}>{confirm ? tx('삭제 확인') : tx('삭제')}</button>}
      <small>{provider === 'compatible' ? tx('같은 기본 주소에서만 키를 공유합니다. 이름을 바꾸면 새 프로필로 저장합니다.')
        : tx('키는 공급자 연결을 공유합니다. 이름을 바꾸면 새 프로필로 저장합니다.')}</small>
    </details>}
    {choice.error && <small role="alert">{choice.error}</small>}
  </div>;
}

export function ConnectionFields({ choice }: { choice: Choice }) {
  const c = choice.options.connection;
  if (!c) return null;
  const local = (baseUrl: string) => choice.changeConnection({ baseUrl, auth:'none', format:'chat' });
  return <div className="vp-connection">
    <div className="vp-examples">
      <span>{tx('로컬 주소 예시')}</span>
      <button type="button" onClick={() => local(ollamaBase)}>Ollama</button>
      <button type="button" data-testid="lm-studio" onClick={() => local(studioBase)}>LM Studio</button>
    </div>
    <label>{tx('API 기본 주소')}
      <input type="url" spellCheck={false} autoComplete="off" maxLength={512} data-testid="compatible-url"
        value={c.baseUrl} onChange={e => choice.changeConnection({ ...c, baseUrl:e.target.value })} />
    </label>
    <small>{tx('API 경로까지 입력하세요. HTTP는 이 PC에서만 허용합니다. 주소에 키를 넣지 마세요.')}</small>
    <div className="vp-pair">
      <label>{tx('요청 형식')}
        <select data-testid="compatible-format" value={c.format} onChange={e =>
          choice.changeConnection({ ...c, format:e.target.value as CompatibleConnection['format'] })}>
          <option value="chat">Chat Completions</option>
          <option value="json">Chat Completions · JSON</option>
          <option value="responses">Responses</option>
        </select>
      </label>
      <label>{tx('인증 방식')}
        <select data-testid="compatible-auth" value={c.auth} onChange={e =>
          choice.changeConnection({ ...c, auth:e.target.value as CompatibleConnection['auth'] })}>
          <option value="none">{tx('키 없음')}</option>
          <option value="bearer">Bearer API Key</option>
        </select>
      </label>
    </div>
    <small>{tx('텍스트 초안과 수정안 전용입니다. 이미지와 도구는 보내지 않으며 실패해도 다른 서버로 전환하지 않습니다.')}</small>
  </div>;
}

export function useCatalog(choice: Choice) {
  const [reply, setReply] = useState<CatalogReply>();
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const { provider, name } = choice;
  useLayoutEffect(() => {
    const invalidate = () => { sequence.current++; setReply(undefined); setLoading(false); };
    invalidate();
    window.addEventListener('vibe-key-changed', invalidate);
    return () => { sequence.current++; window.removeEventListener('vibe-key-changed', invalidate); };
  }, [provider, name, choice.connection?.baseUrl, choice.connection?.auth]);
  const request = async () => {
    const id = ++sequence.current;
    setLoading(true);
    try {
      const result = await window.electron.recipeAssistant.models(provider, !!reply || provider === 'compatible', choice.connection);
      if (id === sequence.current) setReply(result);
    } catch { if (id === sequence.current) setReply({ ok: false }); }
    finally { if (id === sequence.current) setLoading(false); }
  };
  return { reply, loading, request, models: reply?.ok ? reply.models : [] };
}

export function CatalogStatus({ choice, catalog }: { choice: Choice; catalog: ReturnType<typeof useCatalog> }) {
  const { provider, model, purpose } = choice;
  const { reply, request, loading, models } = catalog;
  const item: CatalogModel | undefined = models.find(m => m.id === model);
  const capability = (value?: boolean) => value === undefined ? tx('미확인') : value ? tx('지원') : tx('미지원');
  if (provider === 'compatible') return <div className="vp-catalog">
    <button type="button" disabled={loading || !choice.connection} data-testid="catalog-load" onClick={request}>
      {loading ? tx('불러오는 중…') : tx('연결 확인 · 모델 목록')}
    </button>
    <small role="status">{!reply ? tx('모델 목록만 조회합니다. 생성 요청은 보내지 않습니다.')
      : reply.ok ? tx('연결 성공 · 모델 {0}개', models.length) + (reply.partial ? ' · ' + tx('일부 목록') : '')
      : tx('목록을 읽지 못했습니다. 주소와 인증을 확인하거나 모델 ID를 직접 입력하세요.')}</small>
  </div>;
  return <div className="vp-catalog">
    {provider === 'vertex' || provider === 'vertexAccount'
      ? <small>{tx('Vertex는 기본 목록 또는 모델 ID 직접 입력을 사용하세요.')}</small>
      : <button type="button" disabled={loading} data-testid="catalog-load" onClick={request}>
        {loading ? tx('불러오는 중…') : reply ? tx('목록 새로 고침') : tx('모델 목록 불러오기')}</button>}
    {reply && !reply.ok && <small role="alert">{tx('목록을 읽지 못했습니다. 기존 목록과 직접 입력은 계속 사용할 수 있습니다.')}</small>}
    {reply?.ok && <small>{tx('연결에서 {0}개 확인', models.length)} {reply.partial && tx('일부 목록')}</small>}
    {(reply?.ok || purpose === 'review') &&
      <small>{tx('이미지 입력 {0} · 도구 호출 {1}', capability(item?.images), capability(item?.tools))}</small>}
  </div>;
}

export function RateFields({ choice }: { choice: Choice }) {
  const values = choice.priceFields;
  return <details className="vp-prices">
    <summary>{tx('비용 추정용 단가 (선택)')}</summary>
    <small>{tx('100만 토큰당 USD입니다. 보고된 비용이 없을 때만 사용하며 캐시 할인과 별도 요금은 제외합니다.')}</small>
    <div>{[tx('입력 단가'), tx('출력 단가')].map((title, i) => <label key={title}>{title}
      <input type="number" min={0} step="any" data-testid={'rate-' + i} value={values[i]}
        onChange={e => choice.changePrices(values.map((v, j) => i === j ? e.target.value : v))} />
    </label>)}</div>
  </details>;
}
