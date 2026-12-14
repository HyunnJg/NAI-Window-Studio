import { tx } from '../../interfaceLanguage';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CutRequest, CutResult } from '../../recipeAssistant';

export default function useCutRequest(
  suggest: (request: CutRequest, id: string) => Promise<CutResult> =
    (request, id) => window.electron.recipeAssistant.suggest(request, id),
) {
  const current = useRef<string>();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CutResult & { requestId?: string }>();
  const reset = useCallback(() => setResult(undefined), []);

  useEffect(
    () => () => {
      const id = current.current;
      current.current = undefined;
      if (id) window.electron.recipeAssistant.cancel(id).catch(() => {});
    },
    [],
  );

  const run = async (request: CutRequest): Promise<CutResult | undefined> => {
    if (current.current) return;
    const id = crypto.randomUUID();
    current.current = id;
    reset();
    setPending(true);
    try {
      const reply = await suggest(request, id);
      if (current.current === id) {
        setResult({ ...reply, requestId: id });
        return reply;
      }
    } catch {
      if (current.current === id) {
        const failure = { ok: false as const, message: tx('응답을 받지 못했습니다.') };
        setResult(failure);
        return failure;
      }
    } finally {
      if (current.current === id) {
        current.current = undefined;
        setPending(false);
      }
    }
  };

  const cancel = async () => {
    const id = current.current;
    if (!id) return;
    try {
      const stopped = await window.electron.recipeAssistant.cancel(id);
      if (!stopped || current.current !== id) return;
      current.current = undefined;
      setPending(false);
      setResult({ ok: false, message: tx('요청을 취소했습니다.') });
    } catch {
      if (current.current === id)
        setResult({
          ok: false,
          message: tx('취소를 확인하지 못했습니다. 다시 시도하세요.'),
        });
    }
  };
  return { run, cancel, reset, pending, result };
}
