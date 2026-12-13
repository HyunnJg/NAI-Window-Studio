import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  useRef,
} from 'react';
import './App.css';
import { runtimeOptions } from '../runtime';
import {
  tx,
  setInterfaceLanguage,
  readInterfaceLanguage,
  type InterfaceLanguage,
} from '../../interfaceLanguage';
import {
  prepareRestart,
  type RestartFailure,
} from '../network/restartPreparation';
import WorkspaceThemePicker, {
  readWorkspaceTheme,
  usesDarkColors,
  type WorkspaceTheme,
} from './WorkspaceThemePicker';
import type { Config } from '../../main/config';
import PreviewWorkspace from './PreviewWorkspace';
import WorkspaceProjectControls from './WorkspaceProjectControls';
import { finishProjectClose } from '../projects/finishProjectClose';
import { ProjectController } from '../projects/projectController';
import StudioSettings, { useStudioUpdates } from './StudioSettings';
import NaiAuthSettings from './NaiAuthSettings';
import {
  createWorkspaceState,
  type WorkspaceState,
  PreviewRequest,
  previewErrorMessage,
} from '../preview/workspaceDraft';
import { WorkspaceQueue } from '../preview/workspaceQueue';
import ConnectedWorkspace from './ConnectedWorkspace';
import { createEmptyWorkspace } from '../generation/connectedDraft';
import { renderDraftPreview } from '../preview/previewArtwork';

export default function App() {
  const [alert, setAlert] = useState('');
  useEffect(() => {
    if (!alert) return undefined;
    const timer = window.setTimeout(() => setAlert(''), 5000);
    return () => window.clearTimeout(timer);
  }, [alert]);
  const preview = runtimeOptions.mockBackend;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const freshWorkspace = preview ? createWorkspaceState : createEmptyWorkspace;
  const [workspace, setWorkspace] = useState(freshWorkspace);
  const nextPreviewResult = useRef(1);
  const recordPreviewResult = (
    image: string,
    request: PreviewRequest,
    sceneName: string,
  ) => {
    const id = nextPreviewResult.current;
    nextPreviewResult.current += 1;
    setWorkspace((previous) => ({
      ...previous,
      selectedResult: id,
      results: [{ id, image, request, sceneName }, ...previous.results].slice(
        0,
        120,
      ),
    }));
    return id;
  };
  const [workspaceQueue] = useState(
    () =>
      new WorkspaceQueue({
        render: renderDraftPreview,
        onResult: recordPreviewResult,
        onError: (error) => setAlert(previewErrorMessage(error)),
      }),
  );
  useEffect(() => () => workspaceQueue.dispose(), [workspaceQueue]);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const singlePreviewBusy = useRef(false);
  const [projectClosing, setProjectClosing] = useState(false);
  const projectClosingRef = useRef(false);
  const projectTasksBusy = useCallback(() => {
    const queue = workspaceQueue.getSnapshot();
    return (
      singlePreviewBusy.current ||
      queue.active ||
      queue.running ||
      queue.jobs.some(
        (job) => job.status === 'pending' || job.status === 'running',
      )
    );
  }, [workspaceQueue]);
  const [project] = useState(
    () =>
      new ProjectController({
        client: window.electron?.projects,
        workspace: () => workspaceRef.current,
        busy: projectTasksBusy,
        reset: () => {
          const next = freshWorkspace();
          workspaceRef.current = next;
          setWorkspace(next);
          workspaceQueue.clear();
        },
        apply: (snapshot) => {
          const { scenes, selectedSceneId } = snapshot.project;
          const { draft } = scenes.find(
            (scene) => scene.id === selectedSceneId,
          )!;
          const next: WorkspaceState = {
            scenes,
            selectedSceneId,
            draft,
            selectedCharacter: draft.characters[0]?.id ?? '',
            scenario: 'success',
            results: [],
            selectedResult: 0,
          };
          workspaceRef.current = next;
          setWorkspace(next);
          workspaceQueue.clear();
        },
      }),
  );
  const projectView = useSyncExternalStore(
    project.subscribe,
    project.getSnapshot,
  );
  useEffect(
    () =>
      window.electron?.projectLifecycle.onCloseRequested(() => {
        if (projectClosingRef.current) return;
        projectClosingRef.current = true;
        setProjectClosing(true);
        (async () => {
          try {
            if (projectTasksBusy() || project.getSnapshot().operation) {
              setAlert(
                tx(
                  '저장·생성·형식 변환이나 프리셋 편집을 마친 후 닫아 주세요. 프리셋은 라이브러리에서 저장하거나 편집을 취소할 수 있습니다.',
                ),
              );
              await window.electron.projectLifecycle.cancelClose();
              return;
            }
            if (!(await project.prepareLeave()) || projectTasksBusy()) {
              await window.electron.projectLifecycle.cancelClose();
              return;
            }
            await finishProjectClose(
              () => window.electron.projectLifecycle.finishClose(),
              (message) => setAlert(message),
            );
          } catch {
            setAlert(
              tx(
                '저장 상태를 확인하지 못해 닫기를 중단했습니다. 입력은 유지됩니다.',
              ),
            );
            await window.electron.projectLifecycle.cancelClose();
          } finally {
            projectClosingRef.current = false;
            setProjectClosing(false);
          }
        })();
      }),
    [project, projectTasksBusy],
  );
  const projectContentRoot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    projectContentRoot.current?.toggleAttribute(
      'inert',
      !!projectView.operation || projectClosing,
    );
  }, [projectView.operation, projectClosing]);
  const [language, setLanguage] = useState<InterfaceLanguage>('ko');
  const [languageFailed, setLanguageFailed] = useState(false);
  const applyLanguage = (value: unknown) => {
    const next = setInterfaceLanguage(value);
    document.documentElement.lang = next;
    setLanguage(next);
  };
  const [theme, setTheme] = useState<WorkspaceTheme>('dark');
  const [preferenceBusy, setPreferenceBusy] = useState(true);
  const [colorScheme] = useState(() =>
    window.matchMedia('(prefers-color-scheme: dark)'),
  );
  const [systemDark, setSystemDark] = useState(colorScheme.matches);
  const darkMode = usesDarkColors(theme, systemDark);
  const pastel = theme === 'blossom' || theme === 'sky' || theme === 'leaf';
  useEffect(() => {
    const update = () => setSystemDark(colorScheme.matches);
    colorScheme.addEventListener('change', update);
    update();
    return () => colorScheme.removeEventListener('change', update);
  }, [colorScheme]);
  const configClient = window.electron?.ipcRenderer;
  const previewLanguageKey = 'sdstudio.preview.language';
  const previewThemeKey = 'sdstudio.preview.theme';
  useEffect(() => {
    let active = true;
    async function loadPreferences() {
      try {
        const config: Config =
          !preview && configClient
            ? await configClient.invoke('get-config')
            : {};
        const saved = preview
          ? localStorage.getItem(previewThemeKey)
          : config.workspaceTheme;
        if (active) {
          applyLanguage(
            preview
              ? localStorage.getItem(previewLanguageKey)
              : config.workspaceLanguage,
          );
          setTheme(readWorkspaceTheme(saved, config.whiteMode));
        }
      } catch {
        if (active) setAlert(tx('언어와 테마 설정을 읽지 못했습니다.'));
      } finally {
        if (active) setPreferenceBusy(false);
      }
    }
    loadPreferences();
    return () => {
      active = false;
    };
  }, [preview, configClient]);
  const chooseLanguage = async (value: InterfaceLanguage) => {
    if (preferenceBusy || language === value) return;
    setPreferenceBusy(true);
    setLanguageFailed(false);
    try {
      if (preview) {
        localStorage.setItem(previewLanguageKey, value);
      } else {
        const config: Config = await configClient.invoke('get-config');
        await configClient.invoke('set-config', {
          ...config,
          workspaceLanguage: value,
        });
      }
      applyLanguage(value);
    } catch {
      setLanguageFailed(true);
    } finally {
      setPreferenceBusy(false);
    }
  };
  const chooseTheme = async (value: WorkspaceTheme) => {
    if (preferenceBusy || value === theme) return true;
    setPreferenceBusy(true);
    try {
      if (preview) {
        localStorage.setItem(previewThemeKey, value);
      } else {
        const config = await configClient.invoke('get-config');
        await configClient.invoke('set-config', {
          ...config,
          workspaceTheme: value,
          whiteMode: !usesDarkColors(value, colorScheme.matches),
        });
      }
      setTheme(value);
      return true;
    } catch {
      return false;
    } finally {
      setPreferenceBusy(false);
    }
  };
  async function prepareSettingsRestart(
    install?: () => Promise<void>,
  ): Promise<RestartFailure | undefined> {
    if (projectClosingRef.current || project.getSnapshot().operation)
      return 'PROJECT_NOT_READY';
    projectClosingRef.current = true;
    setProjectClosing(true);
    try {
      const failure = await prepareRestart(projectTasksBusy, () =>
        project.prepareLeave(),
      );
      if (!failure && install) await install();
      return failure;
    } finally {
      projectClosingRef.current = false;
      setProjectClosing(false);
    }
  }
  const updates = useStudioUpdates(prepareSettingsRestart);
  const settingsButton = (
    <button
      type="button"
      data-testid="open-api-settings"
      aria-haspopup="dialog"
      aria-label={
        updates.status?.available ? tx('설정 · 새 버전 있음') : tx('설정')
      }
      title={
        updates.status?.available
          ? tx('새 버전이 있습니다. 설정 → 업데이트에서 확인하세요.')
          : tx('환경설정')
      }
      onClick={() => setSettingsOpen(true)}
    >
      {tx('설정')}
      {updates.status?.available && (
        <span className="studio-update-dot" aria-hidden="true" />
      )}
    </button>
  );
  const languagePicker = (
    <div className="settings-language">
      <label htmlFor="workspace-language">{tx('표시 언어')}</label>
      <select
        id="workspace-language"
        data-testid="workspace-language"
        disabled={preferenceBusy}
        value={language}
        onChange={(event) =>
          chooseLanguage(readInterfaceLanguage(event.target.value))
        }
      >
        <option value="ko" lang="ko">
          한국어
        </option>
        <option value="en" lang="en">
          English
        </option>
        <option value="ja" lang="ja">
          日本語
        </option>
      </select>
      {languageFailed && (
        <small role="alert">
          {tx('표시 언어를 저장하지 못했습니다. 다시 선택해 주세요.')}
        </small>
      )}
    </div>
  );
  const themePicker = (
    <WorkspaceThemePicker
      theme={theme}
      busy={preferenceBusy}
      choose={chooseTheme}
    />
  );
  useEffect(() => {
    const preventNavigation = (event: DragEvent) => event.preventDefault();
    window.addEventListener('dragover', preventNavigation);
    window.addEventListener('drop', preventNavigation);
    return () => {
      window.removeEventListener('dragover', preventNavigation);
      window.removeEventListener('drop', preventNavigation);
    };
  }, []);
  const content = preview ? (
    <PreviewWorkspace
      project={project}
      projectLocked={!!projectView.operation || projectClosing}
      onBusyChange={(value) => {
        singlePreviewBusy.current = value;
      }}
      state={workspace}
      setState={setWorkspace}
      queue={workspaceQueue}
      onResult={recordPreviewResult}
      darkMode={darkMode}
      settingsButton={settingsButton}
      renderPreview={renderDraftPreview}
    />
  ) : (
    <ConnectedWorkspace
      state={workspace}
      setState={setWorkspace}
      project={project}
      projectLocked={!!projectView.operation || projectClosing}
      darkMode={darkMode}
      onBusyChange={(value) => {
        singlePreviewBusy.current = value;
      }}
      onOpenAuth={() => setSettingsOpen(true)}
      settingsButton={settingsButton}
    />
  );
  return (
    <div
      className={darkMode ? 'dark' : ''}
      data-workspace-theme={theme}
      data-pastel={pastel || undefined}
    >
      <div ref={projectContentRoot} style={{ display: 'contents' }}>
        {content}
      </div>
      {settingsOpen && (
        <StudioSettings
          onClose={() => setSettingsOpen(false)}
          themePicker={themePicker}
          languagePicker={languagePicker}
          updates={updates}
        >
          {(networkBusy, setNetworkBusy) => (
            <NaiAuthSettings
              networkBusy={networkBusy}
              setNetworkBusy={setNetworkBusy}
              offline={runtimeOptions.offline}
              client={window.electron?.naiAuth}
              networkClient={window.electron?.networkMode}
              beforeRestart={() => prepareSettingsRestart()}
            />
          )}
        </StudioSettings>
      )}
      <WorkspaceProjectControls
        controller={project}
        locked={!!projectView.operation || projectClosing}
        mode="dialogs"
        connected={!preview}
      />
      {alert && (
        <div className="fixed top-0 left-0 flex justify-center w-full alert-window">
          <div
            role="alert"
            className="flex justify-between m-4 p-4 rounded-md shadow-xl bg-red-600 text-white w-3/4"
          >
            {alert}{' '}
            <button type="button" onClick={() => setAlert('')}>
              {tx('닫기')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
