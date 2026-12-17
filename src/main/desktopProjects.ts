import { dialog, ipcMain, type BrowserWindow } from 'electron';
import { tx } from '../interfaceLanguage';
import type { WorkspaceGeneration } from './nai/workspaceGeneration';
import type { ProjectService } from './projects/projectService';
import { ProjectCloseCoordinator } from './projects/projectClose';
import registerResultExport from './projects/resultExport';
import { registerWorkspaceBackup } from './projects/workspaceBackupIpc';
import registerImageConversion from './imageConversion';
import { registerProjects } from './projects/projectIpc';
import { PromptLibraryStore } from './prompts/promptLibraryStore';
import { registerPromptLibrary } from './prompts/promptLibraryIpc';

export function registerProjectTools(
  userData: string,
  trustedFrame: (event: Electron.IpcMainInvokeEvent) => boolean,
  getWindow: () => BrowserWindow | null,
  projectService: ProjectService,
  generation: WorkspaceGeneration,
) {
  const promptLibrary = new PromptLibraryStore(userData);
  registerPromptLibrary(ipcMain, promptLibrary, trustedFrame);
  const converting = registerImageConversion(ipcMain, projectService, userData, trustedFrame, async () => {
    const mainWindow = getWindow();
    if (!mainWindow) return undefined;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tx('변환 이미지 저장 폴더'), properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? undefined : result.filePaths[0];
  });
  registerResultExport(ipcMain, projectService, userData,
    trustedFrame,
    async (defaultPath, extension) => {
      const mainWindow = getWindow();
      if (!mainWindow) return undefined;
      const result = await dialog.showSaveDialog(mainWindow, { defaultPath, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
      return result.canceled ? undefined : result.filePath;
    });
  registerProjects(
    ipcMain,
    projectService,
    trustedFrame,
    (action, id) => generation.withProjectMutation(action, id),
  );
  registerWorkspaceBackup(ipcMain, projectService, promptLibrary, trustedFrame,
    action => generation.withProjectMutation(action),
    async (restore) => {
      const mainWindow = getWindow();
      if (!mainWindow) return undefined;
      const selection = await dialog.showOpenDialog(mainWindow, {
        title: restore ? tx('복원할 작업실 백업 폴더 선택') : tx('작업실 백업을 저장할 위치 선택'),
        properties: restore ? ['openDirectory'] : ['openDirectory', 'createDirectory'],
      });
      return selection.canceled ? undefined : selection.filePaths[0];
    });
  const projectClose = new ProjectCloseCoordinator(
    () => getWindow()?.webContents.send('workspace-close-request'),
    () => getWindow()?.close(),
    async (state) => {
      const window = getWindow();
      if (!window || window.isDestroyed()) return false;
      const result = await dialog.showMessageBox(window, {
        type: 'warning',
        title: state === 'gone' ? tx('화면이 중단됐습니다') : tx('화면이 응답하지 않습니다'),
        message: tx('저장하지 않은 입력·생성 결과를 확인할 수 없습니다. 저장하지 않고 닫으시겠습니까?'),
        detail: tx('메모리에만 남은 PNG는 사라질 수 있습니다. 저장된 프로젝트 파일은 삭제하지 않습니다. 진행 중이던 저장은 다음 실행에서 확인해야 하며, 남은 잠금이나 부분 기록을 자동 정리하지 않습니다.'),
        buttons: [state === 'gone' ? tx('취소') : tx('기다리기'), tx('저장하지 않고 닫기')],
        defaultId: 0, cancelId: 0, noLink: true,
      });
      return result.response === 1 && getWindow() === window && !window.isDestroyed();
    },
    () => !generation.hasWork(),
  );
  projectClose.register(ipcMain, trustedFrame);
  return { projectClose, converting };
}
