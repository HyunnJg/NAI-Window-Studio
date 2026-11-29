import { useState } from 'react';
import type { NaiAuthClient } from '../../naiAuth';

export default function ImageAnlasBalance({ client }: { client: NaiAuthClient }) {
  const [value, setValue] = useState<number | '조회 중' | '조회 불가'>();

  async function refresh() {
    setValue('조회 중');
    try {
      const result = await client.balance();
      setValue(result.ok ? result.balance : '조회 불가');
    } catch {
      setValue('조회 불가');
    }
  }

  return <>
    <button type="button" onClick={refresh} disabled={value === '조회 중'} data-testid="image-balance-read">
      {value === undefined ? '이미지 Anlas 잔액 조회' : '잔액 다시 조회'}
    </button>
    <span role="status" data-testid="image-balance-value">
      {typeof value === 'number' ? `조회한 잔액 ${value.toLocaleString('ko-KR')} Anlas` : value}
    </span>
  </>;
}
