import { tx } from '../../interfaceLanguage';
import { useMemo, useSyncExternalStore } from 'react';
import { nameRules, validNameRule, resultFilenames, type ResultNameSource, type NameRule } from '../../resultNaming';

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
export function useNameRule(source?: ResultNameSource) {
  const rule = useSyncExternalStore(subscribe, readRule, readRule);
  const names = useMemo(
    () => source && rule !== 'default' ? resultFilenames(source.images, source.scenes, rule) : undefined,
    [source, rule],
  );
  return [rule, setRule, names] as const;
}
export function ResultNameRule({
  rule,
  onChange,
  disabled = false,
}: {
  rule: NameRule;
  onChange: (v: NameRule) => void;
  disabled?: boolean;
}) {
  return (
    <label>{tx('파일명 규칙')}{' '}
      <select
        disabled={disabled}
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
