import { isProvider } from '../recipeAssistant';
import { safeModel } from '../vibeProfiles';
import { criteria } from '../vibeReview';
import type { VibeTurn, VibeThread } from '../vibeThread';
import { projectCheck, projectId, projectHash } from '../workspaceProject';

export const conversationBytes = 8 * 1024 * 1024;
const string = (v: unknown, length: number) => {
  projectCheck(typeof v === 'string' && v.length <= length && !v.includes('\0'));
  return v;
};
const localId = (v: string) => {
  projectCheck(/^[a-zA-Z0-9_-]+$/.test(string(v,100)));
  return v;
};
export function checkAction(action: VibeTurn['action']) {
  projectCheck(action && ['edited','applied','picked','discarded','undone'].includes(action));
  return action;
}

// Rebuild every field, including nested arrays, at the persistence boundary.
function turn(row: VibeTurn): VibeTurn {
  projectId(row.id);
  projectHash(row.sceneHash);
  projectHash(row.model.optionsHash);
  const { provider, model, tier, optionsHash } = row.model;
  projectCheck(isProvider(provider) && safeModel(model, provider) &&
    ['', 'priority','flex','fast'].includes(tier) && ['suggested','failed','cancelled'].includes(row.outcome));
  const result: VibeTurn = {
    id:row.id, sceneId:localId(row.sceneId), sceneHash:row.sceneHash, sceneName:string(row.sceneName,256),
    model:{ provider, model, tier, optionsHash }, instruction:string(row.instruction,row.review ? 1000 : 4096),
    outcome:row.outcome,
  };
  if (row.end !== undefined) {
    projectCheck(row.end === 'unknown' ? row.outcome === 'failed' :
      (row.end === 'unsent' || row.end === 'stopped') && row.outcome === 'cancelled');
    result.end = row.end;
  }
  if (row.action !== undefined) {
    projectCheck(row.outcome === 'suggested' && !!row.review === (row.action === 'picked'));
    result.action = checkAction(row.action);
  }
  if (row.target) {
    const { id, editable, hash } = row.target;
    projectHash(hash);
    projectCheck(!row.review && /^(scene-1|(?:draft|recipe)-(?:[1-9]|[1-5]\d|60))$/.test(string(id,20)) &&
      ['emotion','setting','both'].includes(editable));
    result.target = {id, editable, hash};
  }
  if (row.review) {
    const { criteria:checks, sources, findings } = row.review;
    projectCheck(provider !== 'compatible' && !row.suggestion &&
      Array.isArray(checks) && checks.length && checks.length <= criteria.length &&
      checks.every(c => criteria.includes(c)) && Array.isArray(sources) && sources.length >= 2 && sources.length <= 25);
    const numbers = new Set<number>();
    result.review = { criteria:[...checks], sources:sources.map(source => {
      const {number,kind} = source;
      projectCheck(Number.isSafeInteger(number) && number > 0 && !numbers.has(number));
      numbers.add(number);
      if (kind === 'file') return { number, kind };
      projectHash(source.sha256);
      const id = localId(source.id);
      if (kind === 'reference') return { number, kind, id, sceneId:localId(source.sceneId), sha256:source.sha256 };
      projectCheck(kind === 'result');
      return { number, kind, id, sha256:source.sha256 };
    }) };
    if (findings) {
      numbers.delete(sources[0].number);
      projectCheck(Array.isArray(findings) && findings.length === numbers.size);
      result.review.findings = findings.map(({number,verdict,reason}) => {
        projectCheck(numbers.delete(number) && ['same','different','uncertain'].includes(verdict));
        return { number, verdict, reason:string(reason,4096) };
      });
    }
  } else if (row.suggestion) {
    const { cuts, repeats } = row.suggestion;
    projectCheck(Array.isArray(cuts) && cuts.length > 0 && cuts.length <= 60 &&
      Number.isInteger(repeats) && repeats >= 0 && repeats <= 60);
    // A revision reply in the live editor also contains the locked half of the original cut.
    // Only retain the part the user asked the assistant to edit.
    if (result.target) projectCheck(cuts.length === 1 && repeats === 0);
    result.suggestion = { repeats, cuts:cuts.map(c => ({
      name:result.target ? '' : string(c.name,120),
      setting:result.target?.editable === 'emotion' ? '' : string(c.setting,4096),
      emotion:result.target?.editable === 'setting' ? '' : string(c.emotion,4096),
    })) };
  }
  projectCheck((row.outcome === 'suggested') === !!(result.suggestion || result.review?.findings));
  return result;
}

export function checkedThread(value: VibeThread): VibeThread {
  projectId(value.id);
  const title = string(value.title,80).trim();
  projectCheck(title && Array.isArray(value.turns) && value.turns.length > 0 && value.turns.length <= 100);
  const turns = value.turns.map(turn);
  projectCheck(new Set(turns.map(t=>t.id)).size === turns.length);
  return { id:value.id, title, turns };
}
