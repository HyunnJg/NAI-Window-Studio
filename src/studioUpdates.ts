export type StudioLink = 'latest' | 'history' | 'feedback';

export interface StableRelease {
  version: string;
  notes: string;
  checkedAt: number;
}

export interface UpdateStatus {
  current: string;
  system: string;
  automatic: boolean;
  latest?: StableRelease;
  available: boolean;
  error?: 'network' | 'limit' | 'invalid' | 'storage' | 'offline';
}

export interface UpdateClient {
  status: () => Promise<UpdateStatus>;
  check: (trigger: 'manual' | 'startup') => Promise<UpdateStatus>;
  setAutomatic: (enabled: boolean) => Promise<UpdateStatus>;
  open: (target: StudioLink) => Promise<boolean>;
}
