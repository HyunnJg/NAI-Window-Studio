export const stable = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

export function isNewer(current: string, latest: string) {
  const [base, prerelease] = current.split('+')[0].split('-');
  if (!stable.test(base) || !stable.test(latest)) return false;
  const installed = base.split('.').map(Number);
  const target = latest.split('.').map(Number);
  const index = target.findIndex((n, i) => n !== installed[i]);
  return index < 0 ? !!prerelease : target[index] > installed[index];
}

export type UpdateAction =
  'enable' | 'disable' | 'download' | 'cancel' | 'install';
export interface UpdateTransfer {
  phase: 'idle' | 'downloading' | 'ready' | 'installing' | 'failed';
  version?: string;
  received?: number;
  size?: number;
  problem?:
    | 'invalid'
    | 'interrupted'
    | 'network'
    | 'busy'
    | 'install'
    | 'storage'
    | 'cancelled';
}

export type StudioLink = 'latest' | 'history' | 'feedback';

export interface StableRelease {
  version: string;
  notes: string;
  checkedAt: number;
}

export interface UpdateStatus {
  transfer?: UpdateTransfer;
  automaticDownload?: boolean;
  current: string;
  system: string;
  automatic: boolean;
  latest?: StableRelease;
  available: boolean;
  error?: 'network' | 'limit' | 'invalid' | 'storage' | 'offline';
}

export interface UpdateClient {
  transfer: (action: UpdateAction) => Promise<UpdateStatus>;
  status: () => Promise<UpdateStatus>;
  check: (trigger: 'manual' | 'startup') => Promise<UpdateStatus>;
  setAutomatic: (enabled: boolean) => Promise<UpdateStatus>;
  open: (target: StudioLink) => Promise<boolean>;
}
