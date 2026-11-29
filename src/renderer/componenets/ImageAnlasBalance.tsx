import { useState } from 'react';
import type { ImageBalanceResult, NaiAuthClient } from '../../naiAuth';

type BalanceState = ImageBalanceResult | 'loading' | undefined;

function balanceMessage(state: BalanceState) {
  if (!state) return '';
  if (state === 'loading') return '조회 중';
  if (state.ok) return `조회한 잔액 ${state.balance.toLocaleString('ko-KR')} Anlas`;
  switch (state.code) {
    case 'BALANCE_ACCESS_DENIED':
      return 'NovelAI가 잔액 조회를 거부했습니다. 등록한 API 토큰을 확인해 주세요.';
    case 'TOKEN_MISSING':
      return '잔액을 조회하려면 NovelAI API 토큰을 등록해 주세요.';
    case 'CANCELLED':
      return '조회 중 토큰 상태가 바뀌었습니다. 잔액을 다시 조회해 주세요.';
    case 'NETWORK':
      return '잔액을 조회하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.';
    default:
      return '조회 불가. 잠시 후 다시 시도해 주세요.';
  }
}

export default function ImageAnlasBalance({ client, onOpenAuth }: {
  client: NaiAuthClient;
  onOpenAuth?: () => void;
}) {
  const [state, setState] = useState<BalanceState>();
  const showTokenSettings = state && state !== 'loading' && !state.ok &&
    (state.code === 'BALANCE_ACCESS_DENIED' || state.code === 'TOKEN_MISSING');

  async function refresh() {
    setState('loading');
    try {
      setState(await client.balance());
    } catch {
      setState({ ok: false, code: 'NETWORK' });
    }
  }

  return <>
    <button type="button" onClick={refresh} disabled={state === 'loading'} data-testid="image-balance-read">
      {state === undefined ? '이미지 Anlas 잔액 조회' : '잔액 다시 조회'}
    </button>
    <span role="status" data-testid="image-balance-value">
      {balanceMessage(state)}
    </span>
    {showTokenSettings && onOpenAuth && (
      <button type="button" onClick={onOpenAuth}>API 토큰 설정 열기</button>
    )}
  </>;
}
