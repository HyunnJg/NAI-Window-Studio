import { tx } from '../../interfaceLanguage';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

const tabs = {
  get browse() { return tx('자료 찾기'); },
  get presets() { return tx('프리셋 편집'); },
  get recipes() { return tx('조합 편집'); },
  get wildcards() { return tx('와일드카드'); },
};
export type ManagementTab = keyof typeof tabs;

export default function WorkspaceManager({
  tab,
  onTab,
  onClose,
  children,
}: {
  tab: ManagementTab;
  onTab: (tab: ManagementTab) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="prompt-library-dialog workspace-manager"
      aria-label={tx('라이브러리')}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <nav aria-label={tx('관리할 자료')}>
          {(Object.keys(tabs) as ManagementTab[]).map((key) => (
            <button
              key={key}
              type="button"
              data-testid={`manage-tab-${key}`}
              aria-pressed={key === tab}
              onClick={() => {
                if (key !== tab) onTab(key);
              }}
            >
              {tabs[key]}
            </button>
          ))}
        </nav>
        <button type="button" data-testid="library-close" onClick={onClose}>{tx('닫기')}</button>
      </header>
      {tab !== 'browse' && <p>
        {
          {
            presets: tx('자주 쓰는 프롬프트를 저장해 현재 씬에 적용합니다.'),
            wildcards: tx('한 컷에서 시드에 따라 후보 중 하나를 고릅니다.'),
            recipes: tx('인물과 상황을 조합해 각 컷을 대기열에 예약합니다.'),
          }[tab]
        }
      </p>}
      {children}
    </dialog>
  );
}
