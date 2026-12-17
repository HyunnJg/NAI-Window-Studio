import { useEffect, useState, useRef } from 'react';
import type { GenerationQueueState } from '../../workspaceGeneration';
import type { ProjectClient } from '../../workspaceProject';
import { ProjectController } from '../projects/projectController';
import type { WorkspaceState } from '../preview/workspaceDraft';
import { createWorkspaceTools, type WorkspaceToolPort } from './workspaceTools';
import type { WorkspaceGenerationControls } from './useWorkspaceGeneration';

type Access = {
  locked: boolean;
  vibeOpen: boolean;
  previewOpen: boolean;
  operating: boolean;
  stopSent: boolean;
  queuePlan: boolean;
  singlePlan: boolean;
  interruption: boolean;
  intervalValid: boolean;
  libraryBlocking: boolean;
  converterBusy: boolean;
  queue?: GenerationQueueState;
  phase: string;
};

export function workspaceToolAccess(s: Access) {
  return {
    canSuggest: s.vibeOpen && !s.locked,
    canPrepare: !s.locked && !s.vibeOpen && !s.previewOpen && !s.operating &&
      !s.queuePlan && !s.singlePlan && !s.interruption && s.intervalValid &&
      !s.libraryBlocking && !s.converterBusy &&
      !(s.queue?.items.some(item => item.status === 'pending') && !s.queue.stopped),
    canStart: !s.operating && !s.stopSent,
    canStop: s.queuePlan || s.phase === 'queue-run' || !!s.queue?.running,
  };
}

interface ToolContext {
  generation: Pick<WorkspaceGenerationControls,
    'queue' | 'queuePlan' | 'singlePlan' | 'stopSent' | 'interruption' | 'intervalValid' |
    'phase' | 'prepareQueue' | 'runQueue' | 'requestStop'
  >;
  state: WorkspaceState;
  project: ProjectController;
  projects: ProjectClient;
  mounted: React.MutableRefObject<boolean>;
  operation: React.MutableRefObject<boolean>;
  locked: boolean;
  vibeOpen: boolean;
  previewOpen: boolean;
  libraryBlocking: boolean;
  converterBusy: boolean;
  offline: boolean;
}

export function useWorkspaceTools({
  generation, state, project, projects, mounted, operation, locked, vibeOpen,
  previewOpen, libraryBlocking, converterBusy, offline,
}: ToolContext) {
  const { queue, queuePlan, singlePlan, stopSent, interruption, intervalValid,
    phase, prepareQueue, runQueue, requestStop } = generation;
  const toolPort = (): WorkspaceToolPort => ({
    enabled: mounted.current && !offline,
    view: project.getSnapshot(),
    state,
    dirty: () => project.dirty(),
    picks: (id) => projects.resultPicks(id),
    queue,
    plan: queuePlan,
    ...workspaceToolAccess({
      locked, vibeOpen, previewOpen, libraryBlocking, converterBusy, intervalValid, phase, queue,
      operating: operation.current, stopSent: !!stopSent.current,
      interruption: !!interruption, singlePlan: !!singlePlan, queuePlan: !!queuePlan,
    }),
    prepare: (ids, count) => prepareQueue(false, ids, undefined, count),
    start: () => { void runQueue(true); },
    stop: requestStop,
    suggest: (request, id) => window.electron.recipeAssistant.suggest(request, id),
  });
  // Keep one MCP subscription while reading current project and queue state per command.
  const latestPort = useRef(toolPort);
  latestPort.current = toolPort;
  const [tools] = useState(() => createWorkspaceTools(() => latestPort.current()));
  useEffect(() => window.electron.studioMcp?.onCommand(tools.mcp), [tools]);
  return tools;
}
