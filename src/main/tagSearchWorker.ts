import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { createTagSearch } from './tagSearch';

const port = parentPort;
if (!port) throw Error('Expected a tag search worker');
const search = createTagSearch(readFileSync(workerData, 'utf8'));
port.on('message', (query: string) => {
  port.postMessage(
    search(query).map(({ word, redirect }) => ({ word, redirect })),
  );
});
