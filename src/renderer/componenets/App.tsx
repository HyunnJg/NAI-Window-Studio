import './App.css';
import { runtimeOptions } from '../runtime';
import { useEffect, useState, useSyncExternalStore, useRef } from 'react';
import { prepareRestart } from '../network/restartPreparation';
import type { Config } from '../../main/config';
import PreviewWorkspace from './PreviewWorkspace';
import WorkspaceProjectControls from './WorkspaceProjectControls';
import { finishProjectClose } from '../projects/finishProjectClose';
import { ProjectController } from '../projects/projectController';
import NaiAuthSettings from './NaiAuthSettings';
import {
  createWorkspaceState,
  PreviewRequest,
  previewErrorMessage,
} from '../preview/workspaceDraft';
import { WorkspaceQueue } from '../preview/workspaceQueue';
import ConnectedWorkspace from './ConnectedWorkspace';
import { createEmptyWorkspace } from '../generation/connectedDraft';
import { renderDraftPreview } from '../preview/previewArtwork';

export function App() {
  const [alert, setAlert] = useState('');
  useEffect(() => {
    if (!alert) return undefined;
    const timer = window.setTimeout(() => setAlert(''), 5000);
    return () => window.clearTimeout(timer);
  }, [alert]);
  const preview = runtimeOptions.mockBackend;
  const [authOpen, setAuthOpen] = useState(false);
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
  const projectTasksBusy = () => {
    const queue = workspaceQueue.getSnapshot();
    return (
      singlePreviewBusy.current ||
      queue.active ||
      queue.running ||
      queue.jobs.some(
        (job) => job.status === 'pending' || job.status === 'running',
      )
    );
  };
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
          const next = {
            ...createWorkspaceState(),
            scenes: snapshot.project.scenes,
            selectedSceneId: snapshot.project.selectedSceneId,
            draft: snapshot.project.scenes.find(
              (scene) => scene.id === snapshot.project.selectedSceneId,
            )!.draft,
            selectedCharacter:
              snapshot.project.scenes.find(
                (scene) => scene.id === snapshot.project.selectedSceneId,
              )!.draft.characters[0]?.id ?? '',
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
                '프로젝트 저장·생성 작업 또는 프리셋 편집을 마치고 닫아 주세요. 프리셋은 라이브러리에서 저장하거나 편집을 취소할 수 있습니다.',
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
              '저장 상태를 확인하지 못해 닫기를 중단했습니다. 입력은 유지됩니다.',
            );
            await window.electron.projectLifecycle.cancelClose();
          } finally {
            projectClosingRef.current = false;
            setProjectClosing(false);
          }
        })();
      }),
    [project],
  );
  const projectContentRoot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    projectContentRoot.current?.toggleAttribute(
      'inert',
      !!projectView.operation || projectClosing,
    );
  }, [projectView.operation, projectClosing]);
  const [darkMode, setDarkMode] = useState(true);
  const configClient = window.electron?.ipcRenderer;
  useEffect(() => {
    let active = true;
    if (!preview && configClient) {
      configClient
        .invoke('get-config')
        .then((config: Config) => {
          if (active) setDarkMode(!config.whiteMode);
        })
        .catch(() => {
          if (active) setAlert('테마 설정을 읽지 못했습니다.');
        });
    }
    return () => {
      active = false;
    };
  }, [preview, configClient]);
  const toggleTheme = async () => {
    try {
      if (!preview && configClient) {
        const config = await configClient.invoke('get-config');
        await configClient.invoke('set-config', {
          ...config,
          whiteMode: darkMode,
        });
      }
      setDarkMode(!darkMode);
    } catch {
      setAlert('테마 설정을 저장하지 못했습니다.');
    }
  };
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
      onToggleTheme={toggleTheme}
      onOpenAuth={() => setAuthOpen(true)}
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
      onOpenAuth={() => setAuthOpen(true)}
      onToggleTheme={toggleTheme}
    />
  );
  return (
    <div className={darkMode ? 'dark' : ''}>
      <div ref={projectContentRoot} style={{ display: 'contents' }}>
        {content}
      </div>
      {authOpen && (
        <NaiAuthSettings
          onClose={() => setAuthOpen(false)}
          offline={runtimeOptions.offline}
          client={window.electron?.naiAuth}
          networkClient={window.electron?.networkMode}
          beforeRestart={async () => {
            if (projectClosingRef.current) return 'PROJECT_NOT_READY';
            projectClosingRef.current = true;
            setProjectClosing(true);
            try {
              return await prepareRestart(projectTasksBusy, () =>
                project.prepareLeave(),
              );
            } finally {
              projectClosingRef.current = false;
              setProjectClosing(false);
            }
          }}
        />
      )}
      <WorkspaceProjectControls
        controller={project}
        locked={!!projectView.operation || projectClosing}
        mode="dialogs"
      />
      {alert && (
        <div className="fixed top-0 left-0 flex justify-center w-full alert-window">
          <div
            role="alert"
            className="flex justify-between m-4 p-4 rounded-md shadow-xl bg-red-600 text-white w-3/4"
          >
            {alert}{' '}
            <button type="button" onClick={() => setAlert('')}>
              닫기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
