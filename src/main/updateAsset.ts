/* eslint import/prefer-default-export: off */
import { net, session } from 'electron';
import type { Download } from './windowsUpdate';
import { trustedRedirect } from './signedUpdate';

// Only fixed repository assets. Never send cookies or forward a second redirect.
const downloadAsset: Download = (url, signal, receive) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const request = net.request({
      url,
      session: session.defaultSession,
      credentials: 'omit',
      redirect: 'manual',
      headers: {
        'User-Agent': 'NAI-Window-Studio',
        'Cache-Control': 'no-cache',
      },
    });
    let redirected = false;
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    let abort: () => void;
    function finish(error?: unknown) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (!error) {
        resolve();
        return;
      }
      reject(error);
      request.abort();
    }
    abort = () => {
      finish(Error('Download interrupted'));
    };
    function resetTimeout() {
      clearTimeout(timer);
      timer = setTimeout(abort, 30000);
    }
    signal.addEventListener('abort', abort, { once: true });
    request.on('redirect', (status, method, location) => {
      if (
        redirected ||
        status !== 302 ||
        method !== 'GET' ||
        !trustedRedirect(location)
      ) {
        abort();
        return;
      }
      redirected = true;
      request.followRedirect();
    });
    request.on('error', abort);
    request.on('response', (res) => {
      res.on('error', abort);
      res.on('aborted', abort);
      if (res.statusCode !== 200) {
        abort();
        return;
      }
      res.on('data', (chunk: Buffer) => {
        if (done) return;
        resetTimeout();
        try {
          receive(chunk);
        } catch (error) {
          finish(error);
        }
      });
      res.on('end', () => finish());
    });
    resetTimeout();
    request.end();
  });

export default downloadAsset;
