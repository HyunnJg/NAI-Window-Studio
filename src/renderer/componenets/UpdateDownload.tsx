import { tx } from '../../interfaceLanguage';
import type { UpdateAction, UpdateStatus } from '../../studioUpdates';
import { runtimeOptions } from '../runtime';

const messages = {
  get invalid() { return tx('서명이나 파일이 일치하지 않아 설치를 막았습니다. 다시 다운로드해 주세요.'); },
  get interrupted() { return tx('다운로드가 중간에 멈췄습니다. 다시 다운로드해 주세요.'); },
  get network() { return tx('설치 파일을 받지 못했습니다. 연결 상태와 정식판 다운로드 페이지를 확인하세요.'); },
  get busy() { return tx('진행 중인 작업이 있습니다. 예약을 마치거나 비우고 저장·변환이 끝난 뒤 다시 시도하세요.'); },
  get install() { return tx('설치가 완료되지 않았습니다. 다시 시도하거나 정식판 다운로드 페이지에서 설치하세요.'); },
  get storage() { return tx('설치 파일을 저장할 수 없습니다. 여유 공간과 권한을 확인하세요.'); },
  get cancelled() { return tx('다운로드를 취소했습니다.'); },
};

export default function UpdateDownload({
  status,
  busy,
  run,
}: {
  status: UpdateStatus;
  busy: boolean;
  run: (action: UpdateAction) => Promise<void>;
}) {
  const { offline } = runtimeOptions;
  const { transfer, latest } = status;
  if (!transfer) return null;
  const { version, phase, problem, size, received = 0 } = transfer;
  const ready = phase === 'ready' && (!latest || latest.version === version);
  const percent = size ? Math.floor((received / size) * 100) : undefined;
  return (
    <>
      <label className="nai-choice" htmlFor="auto-download">
        <input
          type="checkbox"
          id="auto-download"
          checked={!!status.automaticDownload}
          disabled={
            busy || !status.automatic || (offline && !status.automaticDownload)
          }
          onChange={(e) => run(e.target.checked ? 'enable' : 'disable')}
        />{tx('새 정식판 자동 다운로드')}</label>
      <p className="settings-hint">{tx('자동 확인을 켜면 자동 다운로드도 선택할 수 있습니다. 설치와 재시작은 매번 승인을 받습니다.')}</p>
      {problem && <p role="status">{messages[problem]}</p>}
      {phase === 'downloading' && (
        <div className="settings-version">
          <div>
            <strong>
              {version} {size ? tx('다운로드 중') : tx('서명 확인 중')}{' '}
              {percent !== undefined && `${percent}%`}
            </strong>
            <progress
              aria-label={tx('업데이트 다운로드')}
              max={100}
              value={percent}
            />
          </div>
          <button
            type="button"
            disabled={busy}
            data-testid="cancel-update"
            onClick={() => run('cancel')}
          >{tx('다운로드 취소')}</button>
        </div>
      )}
      {ready && (
        <div className="settings-version">
          <strong>{tx('{0} 설치 준비 완료', version)}</strong>
          <button
            type="button"
            disabled={busy || offline}
            data-testid="install-update"
            onClick={() => run('install')}
          >{tx('설치하고 다시 시작…')}</button>
        </div>
      )}
      {!ready &&
        phase !== 'downloading' &&
        status.available &&
        phase !== 'installing' && (
          <div className="nai-actions">
            <button
              type="button"
              disabled={busy || offline}
              data-testid="download-update"
              onClick={() => run('download')}
            >
              {latest?.version} {problem ? tx('다시 다운로드') : tx('다운로드')}
            </button>
          </div>
        )}
    </>
  );
}
