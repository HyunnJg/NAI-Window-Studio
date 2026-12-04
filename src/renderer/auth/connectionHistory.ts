import { useState } from 'react';
import type { Provider } from '../../recipeAssistant';

type Service = Provider | 'novelai';
type Check = { ok: boolean; model?: string };

// One receipt per provider in this app run. Never retain credentials or response bodies.
const checks = new Map<Service, Check>();

export function forgetConnection(service: Service) {
  checks.delete(service);
}

export function useConnectionHistory(service: Service) {
  const [last, setLast] = useState(() => checks.get(service));
  const record = (ok: boolean, model?: string) => {
    const check = { ok, model };
    checks.set(service, check);
    setLast(check);
  };
  const label = last
    ? `이번 실행의 마지막 연결 확인 · ${last.model ? last.model + ' · ' : ''}${last.ok ? '성공' : '실패'}`
    : '이번 실행의 연결 확인 전';
  return { label, record };
}
