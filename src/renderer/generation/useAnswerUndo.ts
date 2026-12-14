import { useEffect, useState } from 'react';

type Change<T> = { before: T; after: T };
const MAX_ANSWERS = 10;

// The matching after-value is the authority to undo. A manual edit, a different
// scene or a new project ends the chain. No queue, image or disk snapshots.
export default function useAnswerUndo<T, Entry extends Change<T> = Change<T>>(current: T, owner = '') {
  const [entries, setEntries] = useState<Array<{ owner: string; entry: Entry }>>([]);
  const last = entries.at(-1);
  const latest = last?.owner === owner && last.entry.after === current ? last.entry : undefined;
  useEffect(() => {
    if (last && !latest) setEntries([]);
  }, [last, latest]);

  const remember = (entry?: Entry) => {
    if (!entry) setEntries([]);
    else setEntries([...(latest ? entries : []), { owner, entry }].slice(-MAX_ANSWERS));
  };
  const undo = (restore: (entry: Entry) => void) => {
    if (!latest) return;
    restore(latest);
    setEntries(entries.slice(0, -1));
  };
  return { latest, remember, undo };
}
