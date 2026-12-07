import { useSyncExternalStore } from 'react';
import { nameRules, validNameRule, type NameRule } from '../../resultNaming';

const key = 'nai-window-studio.export-name-rule';
const listeners = new Set<() => void>();
let sessionRule: NameRule | undefined;
function readRule(): NameRule {
  if (sessionRule) return sessionRule;
  try {
    const saved = localStorage.getItem(key);
    if (validNameRule(saved)) return saved;
  } catch {
    /* Storage may be unavailable in this profile. */
  }
  return 'default';
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function setRule(value: NameRule) {
  sessionRule = value;
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Keep the session choice. */
  }
  for (const notify of listeners) notify();
}
export function useNameRule() {
  return [
    useSyncExternalStore(subscribe, readRule, readRule),
    setRule,
  ] as const;
}
export function ResultNameRule({
  rule,
  onChange,
}: {
  rule: NameRule;
  onChange: (v: NameRule) => void;
}) {
  return (
    <label>
      파일명 규칙{' '}
      <select
        value={rule}
        onChange={(e) => {
          if (validNameRule(e.target.value)) onChange(e.target.value);
        }}
      >
        {Object.entries(nameRules).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
