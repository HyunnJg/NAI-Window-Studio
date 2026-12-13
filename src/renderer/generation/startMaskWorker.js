// Webpack resolves the worker URL relative to the packaged renderer.
export default function startMaskWorker() {
  return new Worker(new URL('./maskSelection.worker.ts', import.meta.url));
}
