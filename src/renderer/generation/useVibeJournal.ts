import { useRef, useState } from 'react';
import type { VibeThread, VibeTurn, ThreadChange } from '../../vibeThread';
import type { OpenVibeTools } from './workspaceTools';
import type { CutSuggestion } from '../../recipeAssistant';
import { tx } from '../../interfaceLanguage';

type Change = NonNullable<VibeTurn['action']>;
type Tools = ReturnType<OpenVibeTools>;

export default function useVibeJournal(tools: Tools, initial: VibeTurn[] = []) {
  const [entries, setEntries] = useState<VibeTurn[]>(initial);
  const [saved, setSaved] = useState<VibeThread[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const savedCopy = useRef<VibeThread>();
  const [link] = useState(() => {
    const map = new WeakMap<CutSuggestion, string>();
    for (const t of initial) if (t.suggestion) map.set(t.suggestion,t.id);
    return map;
  });
  const id = tools.status?.projectId;
  const version = useRef(0);

  async function sync(change?: ThreadChange) {
    if (!id || !tools.isCurrent()) return;
    const stamp = ++version.current;
    setBusy(true);
    setMessage('');
    try {
      const { revision } = tools.reviewImages();
      const client = window.electron.projects;
      const reply = change && revision ? await client.changeVibeThreads(id, revision, change)
        : !change ? await client.vibeThreads(id) : undefined;
      if (!tools.isCurrent() || stamp !== version.current) return;
      if (!reply?.ok) {
        setMessage(reply?.code === 'PROJECT_LIMIT' ? tx('대화 저장 공간이 부족합니다. 이전 대화를 정리하세요.')
          : reply?.code === 'PROJECT_CONFLICT' ? tx('같은 이름이 있거나 프로젝트가 바뀌었습니다. 다시 확인하세요.')
          : tx('대화를 읽거나 저장하지 못했습니다.'));
        return;
      }
      setSaved(reply.value);
      if (change?.op === 'save') setMessage(tx('저장했습니다. 이후 대화는 다시 저장해야 합니다.'));
      // A branch may have deleted the saved conversation while this editor was inactive.
      if (savedCopy.current)
        savedCopy.current = reply.value.find((t: VibeThread) => t.id === savedCopy.current?.id);
      return reply.value;
    } catch { if (stamp === version.current) setMessage(tx('대화를 읽거나 저장하지 못했습니다.')); }
    finally { if (stamp === version.current) setBusy(false); }
  }

  const save = async (title: string, turns: VibeTurn[], live: boolean) => {
    const result = await sync({op:'save',title,turns});
    if (result && live) savedCopy.current = result[0];
    return !!result;
  };

  function record(turn: VibeTurn) {
    if (!tools.isCurrent()) return;
    if (turn.suggestion) link.set(turn.suggestion, turn.id);
    setEntries(list => [...list, turn]);
    setMessage('');
  }
  function mark(answer: CutSuggestion | string | undefined, action: Change) {
    const turnId = typeof answer === 'string' ? answer : answer && link.get(answer);
    if (!turnId) return;
    setEntries(list => list.map(t => t.id === turnId ? {...t, action} : t));
    const copy = savedCopy.current;
    if (copy?.turns.some(t => t.id === turnId)) void sync({op:'mark',id:copy.id,turnId,action});
  }
  return { entries, saved, message, busy, record, mark, save, sync, link, id, clearMessage: () => setMessage('') };
}
