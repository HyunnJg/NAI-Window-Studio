import { tx, interfaceLanguage } from '../../interfaceLanguage';
import { useEffect, useRef, useState } from 'react';
import type { ImageBalanceResult, NaiAuthClient } from '../../naiAuth';
import { useConnectionHistory } from '../auth/connectionHistory';

type BalanceState = ImageBalanceResult | 'loading' | undefined;

function balanceMessage(state: BalanceState) {
  if (!state) return '';
  if (state === 'loading') return tx('조회 중');
  if (state.ok) return tx('조회한 잔액 {0} Anlas', state.balance.toLocaleString(interfaceLanguage()));
  switch (state.code) {
    case 'BALANCE_ACCESS_DENIED':
      return tx('NovelAI가 잔액 조회를 거부했습니다. 등록한 API 토큰을 확인해 주세요.');
    case 'TOKEN_MISSING':
      return tx('잔액을 조회하려면 NovelAI API 토큰을 등록해 주세요.');
    case 'CANCELLED':
      return tx('조회 중 토큰 상태가 바뀌었습니다. 잔액을 다시 조회해 주세요.');
    case 'OFFLINE':
      return tx('온라인 모드에서 잔액을 조회할 수 있습니다.');
    case 'NETWORK':
      return tx('잔액을 조회하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.');
    default:
      return tx('조회 불가. 잠시 후 다시 시도해 주세요.');
  }
}

export default function ImageAnlasBalance({ client, onOpenAuth, checkConnection = false }: {
  client: NaiAuthClient;
  onOpenAuth?: () => void;
  checkConnection?: boolean;
}) {
  const [state, setState] = useState<BalanceState>();
  const history = useConnectionHistory('novelai');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const showTokenSettings = state && state !== 'loading' && !state.ok &&
    (state.code === 'BALANCE_ACCESS_DENIED' || state.code === 'TOKEN_MISSING');

  async function refresh() {
    setState('loading');
    let reply: ImageBalanceResult;
    try { reply = await client.balance(); }
    catch {
      if (mounted.current) setState({ ok: false, code: 'NETWORK' });
      return;
    }
    if (!mounted.current) return;
    setState(reply);
    if (reply.ok || ['BALANCE_ACCESS_DENIED', 'HTTP_ERROR', 'RESPONSE_FORMAT', 'NETWORK'].includes(reply.code)) {
      history.record(reply.ok);
    }
  }

  return <>
    {checkConnection && <p data-testid="nai-connection-result">{history.label}</p>}
    <button type="button" onClick={refresh} disabled={state === 'loading'} data-testid="image-balance-read">
      {checkConnection ? tx('연결 확인 · Anlas 잔액 조회') : state === undefined ? tx('이미지 Anlas 잔액 조회') : tx('잔액 다시 조회')}
    </button>
    <span role="status" data-testid="image-balance-value">
      {balanceMessage(state)}
    </span>
    {showTokenSettings && onOpenAuth && (
      <button type="button" onClick={onOpenAuth}>{tx('API 토큰 설정 열기')}</button>
    )}
  </>;
}
