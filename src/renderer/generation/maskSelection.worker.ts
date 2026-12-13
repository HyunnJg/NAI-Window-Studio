import { selectMask, type MaskSamples } from './maskSelection';

self.onmessage = (event: MessageEvent<MaskSamples>) => {
  const mask = selectMask(event.data);
  self.postMessage(mask, { transfer: [mask.buffer] });
};
