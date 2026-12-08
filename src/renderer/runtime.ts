import { createRuntimeOptions } from '../runtimeOptions';

export const runtimeOptions =
  (typeof window !== 'undefined' && window.electron?.runtime) ||
  createRuntimeOptions({
    SDSTUDIO_MOCK_BACKEND: process.env.SDSTUDIO_MOCK_BACKEND,
    SDSTUDIO_OFFLINE: process.env.SDSTUDIO_OFFLINE,
  });
