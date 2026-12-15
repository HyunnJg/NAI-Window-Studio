import type { VibeTurn } from '../../vibeThread';
import type { Profile } from '../../vibeProfiles';
import type { ReviewSource } from '../../vibeReview';
import type { CutTarget } from '../../recipeAssistant';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import { editScope } from '../../recipeAssistant';
import { safeModel } from '../../vibeProfiles';

// Compare the live input without persisting the project's prompt or a compatible server address.
export async function fingerprint(value: unknown) {
  const text = JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,'0')).join('');
}

export const criterionNames = { face:'얼굴', outfit:'복장', expression:'표정', pose:'자세' } as const;
export const scopeNames = { emotion:'표정·동작만', setting:'배경·구도만', both:'표정·동작과 배경·구도' } as const;
export const profileHash = (p: Pick<Profile,'connection' | 'extraBody'>) => fingerprint([p.connection, p.extraBody]);
export async function captureTurn(scene: WorkspaceScene, profile: Profile, instruction: string,
  outcome: VibeTurn['outcome'], target?: CutTarget): Promise<VibeTurn> {
  const { provider, model, tier } = profile;
  if (!safeModel(model,provider)) throw Error();
  return {
    id:crypto.randomUUID(), sceneId:scene.id, sceneName:scene.name, sceneHash:await fingerprint(scene.draft),
    model:{provider, model, tier, optionsHash:await profileHash(profile)}, instruction, outcome,
    ...(target && { target:{id:target.id, editable:editScope(target), hash:await fingerprint(target)} }),
  };
}

export function reviewRestore(turn: VibeTurn, current: ReviewSource[]) {
  const saved = turn.review?.sources ?? [];
  const match = saved.map(old => old.kind === 'file' ? undefined :
    current.find(now => now.kind !== 'file' && now.kind === old.kind && now.id === old.id &&
      now.sha256 === old.sha256 && (old.kind !== 'reference' ||
        (now.kind === 'reference' && old.sceneId === now.sceneId)))?.number);
  return { base:match[0], selected:match.slice(1).filter((n): n is number => n !== undefined),
    missing:match.filter(n => n === undefined).length };
}

export type VibeBranch = {
  turns: VibeTurn[];
  source: VibeTurn;
  target?: CutTarget;
  mismatch: boolean;
  profile: Profile;
  draft?: VibeTurn['suggestion'];
};

// Fork only through the selected answer. Restore text to a new editor, never a pending request.
export async function branchAt(turns: VibeTurn[], index: number, scene: WorkspaceScene,
  recipe: {name:string;setting:string;emotion:string}[], profiles: Profile[]): Promise<VibeBranch> {
  const source = turns[index];
  const { model, target } = source;
  let mismatch = scene.id !== source.sceneId || scene.name !== source.sceneName ||
    await fingerprint(scene.draft) !== source.sceneHash;
  let restored: CutTarget | undefined;
  let draft: VibeTurn['suggestion'];
  if (target) {
    const { id, editable } = target;
    const row = id === 'scene-1' ? {name:'',setting:scene.draft.prompt,emotion:''} :
      id.startsWith('recipe-') ? recipe[Number(id.slice(7)) - 1] : undefined;
    if (id.startsWith('draft-') && !mismatch) {
      const slot = Number(id.slice(6)) - 1;
      for (const previous of turns.slice(0,index).reverse()) {
        const cut = previous.suggestion?.cuts[slot];
        if (!cut || previous.target) continue;
        const candidate = { ...cut, id, editable };
        if (await fingerprint(candidate) === target.hash) {
          restored = candidate;
          draft = previous.suggestion;
          break;
        }
      }
    }
    if (row) {
      const candidate = { id, editable, name:row.name, setting:row.setting, emotion:row.emotion };
      if (!mismatch && await fingerprint(candidate) === target.hash) restored = candidate;
    }
    if (!restored) mismatch = true;
  }
  const [active] = profiles;
  let profile: Profile | undefined;
  for (const p of profiles) {
    if (p.provider === model.provider && p.model === model.model && p.tier === model.tier &&
      await profileHash(p) === model.optionsHash) { profile = p; break; }
  }
  mismatch ||= profile !== active;
  // A stored conversation is never an authority for an endpoint, extra JSON or credential.
  profile ??= {name:'',provider:model.provider,model:model.model,tier:model.tier,extraBody:'',
    ...(model.provider === 'compatible' && { connection: {baseUrl:'', auth:'none' as const, format:'chat' as const} })};
  return { turns:turns.slice(0,index+1), source, target:restored, mismatch, profile, draft };
}
