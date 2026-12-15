import type { CutScope, CutSuggestion, Provider } from './recipeAssistant';
import type { Criterion, Finding, ReviewSource } from './vibeReview';

export type VibeEnd = 'unsent' | 'stopped' | 'unknown';

// One deliberate snapshot. No provider payloads, file handles, tickets or undo objects.
export interface VibeTurn {
  id: string;
  sceneId: string;
  sceneName: string;
  sceneHash: string;
  instruction: string;
  model: { provider: Provider; model: string; tier: string; optionsHash: string };
  outcome: 'suggested' | 'failed' | 'cancelled';
  end?: VibeEnd;
  action?: 'edited' | 'applied' | 'picked' | 'discarded' | 'undone';
  target?: { id: string; editable: CutScope; hash: string };
  suggestion?: CutSuggestion;
  review?: {
    criteria: Criterion[];
    sources: (Exclude<ReviewSource, {kind:'file'}> | {kind:'file';number:number})[];
    findings?: Finding[];
  };
}

export interface VibeThread {
  id: string;
  title: string;
  turns: VibeTurn[];
}

export type ThreadChange =
  | { op:'save'; title:string; turns:VibeTurn[] }
  | { op:'delete'; id:string }
  | { op:'mark'; id:string; turnId:string; action:NonNullable<VibeTurn['action']> };
