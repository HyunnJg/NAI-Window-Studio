import { tx, interfaceLanguage } from '../../interfaceLanguage';
import { useEffect, useMemo, useCallback, useState } from 'react';
import type { GenerationClient } from '../../workspaceGeneration';
import { groupPresets, usePresetShortcuts } from './presetShortcuts';
import type { PromptPreset, LibrarySnapshot } from '../../promptLibrary';
import { generationMessage } from './generationPresentation';
import type { ProjectView } from '../projects/projectController';
import { unwrap } from './useWorkspaceGeneration';

export function useWorkspaceShortcuts(
  view: ProjectView,
  setMessage: (message: string) => void,
) {
  const [presets, setPresets] = useState<PromptPreset[]>([]);
  const { shortcuts, change: changeShortcut } = usePresetShortcuts(presets);
  const language = interfaceLanguage();
  const quickGroups = useMemo(
    () => ({
      main: groupPresets(presets, 'main', shortcuts),
      character: groupPresets(presets, 'character', shortcuts),
    }),
    [presets, shortcuts, language],
  );
  const acceptLibrary = useCallback(
    (snapshot: LibrarySnapshot) => setPresets(snapshot.entries),
    [],
  );
  useEffect(() => {
    let alive = true;
    window.electron.promptLibrary
      .read()
      .then((reply) => {
        if (!reply.ok) throw Error(reply.code);
        if (alive) setPresets(reply.value.entries);
        return undefined;
      })
      .catch(() => {
        if (alive && view.restoredLibraryEpoch)
          setMessage(tx('복원한 프리셋 목록을 읽지 못했습니다. 프리셋 관리 창에서 목록을 다시 열어 주세요.'));
      });
    return () => {
      alive = false;
    };
  }, [view.restoredLibraryEpoch]);
  return { presets, shortcuts, changeShortcut, quickGroups, acceptLibrary };
}

export function useResultPreview(
  client: GenerationClient, view: ProjectView, selected: string,
  sceneNames: React.RefObject<{ id: string; name: string }[]>,
  setMessage: (message: string) => void,
) {
  const [preview, setPreview] = useState<{
    projectId: string;
    id: string;
    url: string;
    blob: Blob;
  }>();
  useEffect(() => {
    let alive = true;
    let url = '';
    const projectId = view.id;
    setPreview(undefined);
    if (projectId && selected)
      void client
        .image(projectId, selected)
        .then((reply) => {
          if (!alive) return undefined;
          const bytes = unwrap(reply);
          const blob = new Blob([Uint8Array.from(bytes)], { type: 'image/png' });
          url = URL.createObjectURL(blob);
          setPreview({ projectId, id: selected, url, blob });
          return undefined;
        })
        .catch((error) => {
          if (alive) setMessage(generationMessage(error, sceneNames.current ?? []));
        });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, view.id, selected]);
  return preview;
}
