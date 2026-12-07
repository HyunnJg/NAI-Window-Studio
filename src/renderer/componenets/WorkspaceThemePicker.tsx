import { useRef, useState } from 'react';
import type { Config } from '../../main/config';

export type WorkspaceTheme = NonNullable<Config['workspaceTheme']>;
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
  return theme === 'system' ? systemDark : theme === 'dark' || theme === 'neutral';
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
  const dialog = useRef<HTMLDialogElement>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        data-testid="toggle-workspace-theme"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => {
          setSaveFailed(false);
          dialog.current?.showModal();
        }}
      >
        테마
      </button>
      <dialog
        ref={dialog}
        className="workspace-theme-picker"
        aria-labelledby="theme-picker-title"
      >
        <header>
          <h2 id="theme-picker-title">테마 선택</h2>
          <button
            type="button"
            aria-label="테마 선택 닫기"
            onClick={() => dialog.current?.close()}
          >
            닫기
          </button>
        </header>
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
                if (await choose(id)) dialog.current?.close();
                else setSaveFailed(true);
              }}
            >
              <span className="workspace-theme-swatch" aria-hidden="true" />
              <span>{label}</span>
              <span aria-hidden="true">{theme === id ? '✓' : ''}</span>
            </button>
          ))}
        </div>
        {saveFailed && (
          <p role="alert">
            테마 설정을 저장하지 못했습니다. 다시 선택해 주세요.
          </p>
        )}
      </dialog>
    </>
  );
}
