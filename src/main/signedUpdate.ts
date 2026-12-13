import { createPublicKey, verify } from 'crypto';
import { spki } from './updatePublicKey.json';
import { isNewer } from '../studioUpdates';

export const releaseKey = createPublicKey({
  key: Buffer.from(spki, 'base64'),
  format: 'der',
  type: 'spki',
});
export const manifestName = 'studio-update-win-x64.json';
export const maxManifest = 4096;
export function trustedRedirect(location: string) {
  try {
    const url = new URL(location);
    return (
      url.origin === 'https://release-assets.githubusercontent.com' &&
      !url.username &&
      !url.password &&
      !url.hash &&
      /^\/github-production-release-asset\/1465126582\/[a-f0-9-]+$/.test(
        url.pathname,
      )
    );
  } catch {
    return false;
  }
}

export interface SignedUpdate {
  version: string;
  name: string;
  size: number;
  sha256: string;
  signature: string;
}

export function validateManifest(
  bytes: Buffer,
  current: string,
  expected?: string,
  key = releaseKey,
): SignedUpdate {
  if (bytes.length > maxManifest) throw Error('Invalid manifest size');
  const { version, name, size, sha256, signature } = JSON.parse(
    bytes.toString('utf8'),
  );
  if (
    typeof version !== 'string' ||
    !isNewer(current, version) ||
    (expected !== undefined && version !== expected) ||
    name !== `NAI-Window-Studio-Setup-${version}-win-x64.exe` ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > 512 * 1024 * 1024 ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    typeof signature !== 'string' ||
    !/^[a-zA-Z0-9+/]{86}==$/.test(signature)
  )
    throw Error('Invalid manifest');
  const payload = [
    'NAI-Window-Studio/win-x64/v1',
    version,
    name,
    size,
    sha256,
  ].join('|');
  if (
    !verify(
      'sha256',
      Buffer.from(payload, 'ascii'),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64'),
    )
  )
    throw Error('Untrusted update');
  return { version, name, size, sha256, signature };
}
