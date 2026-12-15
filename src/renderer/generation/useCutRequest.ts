import { useCallback, useState } from 'react';
import type { CutRequest, CutResult } from '../../recipeAssistant';
import { useVibeRun } from './useVibeRun';

export default function useCutRequest(
  suggest: (request: CutRequest, id: string) => Promise<CutResult> =
    (request, id) => window.electron.recipeAssistant.suggest(request, id),
  project?:string,
) {
  const job = useVibeRun(project);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CutResult & { requestId:string; finishedFirst:boolean }>();
  const reset = useCallback(() => setResult(undefined), []);

  const run = async (request: CutRequest): Promise<CutResult | undefined> => {
    const id = crypto.randomUUID();
    reset();
    setPending(true);
    const done = await job.run(id, request.probe ? 'probe' : request.target ? 'revision' : 'draft',
      key => window.electron.recipeAssistant.cancel(key), async canSend => {
        if (!canSend()) throw Error();
        return suggest(request,id);
      });
    if (!done) return;
    setPending(false);
    setResult({ ...done.reply, requestId:id, finishedFirst:done.finishedFirst });
    return done.reply;
  };
  return { run, cancel:job.cancel, stopping:job.stopping, reset, pending, result };
}
