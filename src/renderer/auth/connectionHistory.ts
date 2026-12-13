import { useSyncExternalStore } from 'react';
import { tx } from '../../interfaceLanguage';
import type { Provider } from '../../recipeAssistant';

type Service = Provider | 'novelai';
type Check = { ok: boolean; model?: string };

// One receipt per provider in this app run. Never retain credentials or response bodies.
const checks = new Map<Service, Check>();

const listeners = new Set<() => void>();
function subscribe(update: () => void) {
  listeners.add(update);
  return () => {
    listeners.delete(update);
  };
}

export function forgetConnection(service: Service) {
  if (checks.delete(service)) listeners.forEach((update) => update());
}

export function useConnectionHistory(service: Service) {
  const last = useSyncExternalStore(subscribe, () => checks.get(service));
  const record = (ok: boolean, model?: string) => {
    const check = { ok, model };
    checks.set(service, check);
    listeners.forEach((update) => update());
  };
  const label = last
    ? tx(
        '이번 실행의 마지막 연결 확인 · {0}{1}',
        last.model ? `${last.model} · ` : '',
        tx(last.ok ? '성공' : '실패'),
      )
    : tx('이번 실행의 연결 확인 전');
  return { label, record };
}
