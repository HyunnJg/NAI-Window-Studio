import type { WorkspaceScene } from './renderer/preview/workspaceDraft';
import type { WildcardSweep } from './workspaceGeneration';

// Project order, not the order in which checkboxes or recipe cuts were selected.
export function queueScenes(scenes: WorkspaceScene[], ids: string[]) {
  return scenes.filter((scene) => ids.includes(scene.id));
}

// Called after validating the selection and the 60-shot limit. Only the main
// process supplies real random seeds. No ticket or reservation is made here.
export function scheduleShots(
  scenes: WorkspaceScene[],
  repeats: number,
  nextSeed: () => number,
  sweep?: WildcardSweep,
) {
  const seeds = new Set<number>();
  const chooseSeed = () => {
    let candidate = nextSeed();
    while (seeds.has(candidate)) candidate = (candidate + 1) % 4294967296;
    seeds.add(candidate);
    return candidate;
  };
  return Array.from({ length: scenes.length * repeats }, (_, index) => {
    const scene = scenes[index % scenes.length];
    const repeat = Math.floor(index / scenes.length) + 1;
    const random = !sweep && scene.draft.seedMode === 'random';
    return {
      scene,
      repeat,
      random,
      seed: sweep?.seed ?? (random ? chooseSeed() : Number(scene.draft.seed)),
      candidate: sweep ? { key: sweep.key, index: repeat - 1 } : undefined,
    };
  });
}
