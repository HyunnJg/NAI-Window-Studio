import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Tag } from './tagSearch';

type Result = Pick<Tag, 'word' | 'redirect'>[];

// A single worker answers in order. Autocomplete is optional even on startup failure.
export function startTagSearch(
  csv: string,
  development: boolean,
  warn: (reason: 'missing-file' | 'startup' | 'error' | 'exit' | 'send') => void,
) {
  let worker: Worker | undefined;
  const pending: ((hits: Result) => void)[] = [];
  const stop = () => {
    const active = worker;
    worker = undefined;
    for (const resolve of pending.splice(0)) resolve([]);
    if (active) void active.terminate();
  };
  // An error also emits exit. Clear the worker before reporting either one.
  const failed = (reason: 'error' | 'exit' | 'send', error?: unknown) => {
    if (!worker) return;
    stop();
    warn((error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'missing-file' : reason);
  };
  try {
    worker = new Worker(
      path.join(
        __dirname,
        development ? 'tagSearchWorker.ts' : 'tagSearchWorker.js',
      ),
      {
        workerData: csv,
        execArgv: development
          ? [
              '-r',
              path.resolve(
                __dirname,
                '../../node_modules/ts-node/register/transpile-only.js',
              ),
            ]
          : [],
        ...(development
          ? {
              env: {
                ...process.env,
                TS_NODE_PROJECT: path.resolve(__dirname, '../../tsconfig.json'),
              },
            }
          : {}),
      },
    );
    worker.on('message', (hits: Result) => pending.shift()?.(hits));
    worker.once('error', (error) => failed('error', error));
    worker.once('exit', () => failed('exit'));
  } catch {
    stop();
    warn('startup');
  }
  function search(query: string): Promise<Result> {
    if (!worker || pending.length >= 16 || query.length > 128)
      return Promise.resolve([]);
    const active = worker;
    return new Promise((resolve) => {
      pending.push(resolve);
      try {
        active.postMessage(query);
      } catch {
        failed('send');
      }
    });
  }
  return { search, stop };
}
