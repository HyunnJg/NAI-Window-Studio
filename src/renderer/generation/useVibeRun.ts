import { useLayoutEffect, useRef, useState } from 'react';
import { tx } from '../../interfaceLanguage';
import type { VibeEnd } from '../../vibeThread';

export type Step = 'draft' | 'revision' | 'prepare' | 'review' | 'probe';
export const endLabels = {unsent:'전송 전 취소', stopped:'수신 중단 확인', unknown:'결과 미확인'} as const;
export function endMessage(end:VibeEnd) {
  return tx(endLabels[end]) + (end === 'unsent' ? '' : ' · ' + tx('공급자 처리와 요금은 확인할 수 없습니다. 자동으로 다시 보내지 않습니다.'));
}
type Failure = { ok:false; message:string; end?:VibeEnd; usage?:undefined };
type Run = {
  id:string; stopping:boolean;
  stop:(id:string) => Promise<boolean>;
  expire:() => void;
  timer?:ReturnType<typeof setTimeout>;
};

// Never persist prompts, addresses, pictures or the IPC ID. The marker is not a retry token.
function key(project:string) { return 'vibe.unconfirmed.' + project; }
export function previousRun(project:string) {
  try {
    const marker = localStorage.getItem(key(project));
    return marker && /^(draft|revision|review):[a-f0-9-]{36}$/.test(marker) ? marker : undefined;
  } catch { return undefined; }
}
export function acknowledgeRun(project:string, marker:string) {
  try { if (previousRun(project) === marker) localStorage.removeItem(key(project)); }
  catch { /* A storage failure must not erase an answer. */ }
}
const interrupted = (local:boolean):Failure => local
  ? {ok:false, end:'unsent',message:tx('전송 전 취소')}
  : {ok:false, end:'unknown',message:tx('응답을 받지 못했습니다.')};

export function useVibeRun(project?:string) {
  const current = useRef<Run>();
  const [stopping,setStopping] = useState(false);
  useLayoutEffect(() => () => {
    const job = current.current;
    if (!job) return;
    current.current = undefined;
    if (!job.stopping) void job.stop(job.id).catch(() => {});
    job.expire();
  }, []);

  function cancel() {
    const job = current.current;
    if (!job || job.stopping) return;
    job.stopping = true;
    setStopping(true);
    // An IPC acknowledgement only means the stop was requested. Wait for the actual reply.
    job.timer = setTimeout(job.expire, 10000);
    void job.stop(job.id).catch(() => {});
  }

  async function run<T extends {ok:true} | Omit<Failure,'usage'>>(
    id:string, step:Step, stop:Run['stop'], execute:(canSend:() => boolean) => Promise<T>,
  ) {
    if (current.current) return;
    let expire!:() => void;
    let armed = false;
    const timeout = new Promise<Failure>(resolve => { expire = () => resolve(interrupted(step === 'prepare' || !armed)); });
    const job:Run = { id,stop,expire,stopping:false };
    current.current = job;
    setStopping(false);
    const marker = project && step !== 'prepare' && step !== 'probe' ? step + ':' + crypto.randomUUID() : undefined;
    const canSend = () => {
      if (job !== current.current || job.stopping) return false;
      if (project && marker && !armed) {
        try { localStorage.setItem(key(project),marker); } catch { /* optional recovery hint */ }
      }
      armed = true;
      return true;
    };
    try {
      const reply = await Promise.race([execute(canSend).catch(():Failure => armed && step !== 'prepare'
        ? interrupted(false) : {ok:false,message:tx('비교표를 다시 준비하세요.')}),timeout]);
      if (job !== current.current) return;
      if (project && marker && (reply.ok || reply.end !== 'unknown')) acknowledgeRun(project,marker);
      if (job.stopping && (step === 'prepare' || !armed)) return {reply:interrupted(true),finishedFirst:false};
      return {reply,finishedFirst:job.stopping && reply.ok};
    } finally {
      clearTimeout(job.timer);
      if (job === current.current) { current.current = undefined; setStopping(false); }
    }
  }
  return { run,cancel,stopping };
}
