import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

const tabs = {
  presets: '프리셋',
  wildcards: '와일드카드',
  recipes: '조합',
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
      aria-label="작업 자료 관리"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <nav aria-label="관리할 자료">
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
        <button type="button" data-testid="library-close" onClick={onClose}>
          닫기
        </button>
      </header>
      {children}
    </dialog>
  );
}
