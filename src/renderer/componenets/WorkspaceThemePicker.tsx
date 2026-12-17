import { tx } from '../../interfaceLanguage';
import { useState } from 'react';
import type { Preferences } from '../../main/config';

export type WorkspaceTheme = NonNullable<Preferences['workspaceTheme']>;
const themes = [
  ['system', '시스템 설정'],
  ['dark', '어두운 테마'],
  ['light', '밝은 테마'],
  ['blossom', '벚꽃'],
  ['sky', '하늘'],
  ['leaf', '연두'],
  ['neutral', '중립 회색'],
] as const;

export function usesDarkColors(theme: WorkspaceTheme, systemDark: boolean) {
  return theme === 'system'
    ? systemDark
    : theme === 'dark' || theme === 'neutral';
}

export function readWorkspaceTheme(
  value: unknown,
  whiteMode = false,
): WorkspaceTheme {
  return (
    themes.find(([id]) => id === value)?.[0] ?? (whiteMode ? 'light' : 'dark')
  );
}

export default function WorkspaceThemePicker({
  theme,
  busy,
  choose,
}: {
  theme: WorkspaceTheme;
  busy: boolean;
  choose: (value: WorkspaceTheme) => Promise<boolean>;
}) {
  const [saveFailed, setSaveFailed] = useState(false);
  return (
    <section className="workspace-theme-picker">
      <h3>{tx('작업실 테마')}</h3>
      <p className="settings-hint">{tx('선택한 테마는 바로 적용되며 다음에 열 때도 유지됩니다.')}</p>
      <div className="workspace-theme-options">
        {themes.map(([id, label]) => (
          <button
            type="button"
            key={id}
            data-theme-option={id}
            aria-pressed={theme === id}
            disabled={busy}
            onClick={async () => {
              setSaveFailed(false);
              if (!(await choose(id))) setSaveFailed(true);
            }}
          >
            <span className="workspace-theme-swatch" aria-hidden="true" />
            <span>{tx(label)}</span>
            <span aria-hidden="true">{theme === id ? '✓' : ''}</span>
          </button>
        ))}
      </div>
      {saveFailed && (
        <p role="alert">{tx('테마 설정을 저장하지 못했습니다. 다시 선택해 주세요.')}</p>
      )}
    </section>
  );
}
