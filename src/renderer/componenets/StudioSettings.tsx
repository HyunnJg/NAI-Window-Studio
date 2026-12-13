import { useEffect, useRef, useState, type ReactNode } from 'react';
import { tx, interfaceLanguage } from '../../interfaceLanguage';
import { PRODUCT_NAME } from '../../appIdentity';
import {
  restartFailureMessage,
  type RestartFailure,
} from '../network/restartPreparation';
import UpdateDownload from './UpdateDownload';
import type {
  StudioLink,
  UpdateStatus,
  UpdateAction,
} from '../../studioUpdates';
import { runtimeOptions } from '../runtime';
import './StudioSettings.css';

const errors = {
  get network() {
    return tx(
      'GitHub에 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.',
    );
  },
  get limit() {
    return tx('GitHub에서 요청을 제한했습니다. 잠시 후 다시 확인해 주세요.');
  },
  get invalid() {
    return tx(
      '정식판 정보를 확인하지 못했습니다. GitHub에서 변경 내역을 확인해 주세요.',
    );
  },
  get storage() {
    return tx(
      '업데이트 설정을 저장하지 못했습니다. 저장 공간과 권한을 확인해 주세요.',
    );
  },
  get offline() {
    return tx('오프라인 모드에서는 새 버전을 확인할 수 없습니다.');
  },
};

// The check can finish while the dialog is closed or a queue is running.
export function useStudioUpdates(
  prepareInstall: (
    install: () => Promise<void>,
  ) => Promise<RestartFailure | undefined>,
) {
  const [status, setStatus] = useState<UpdateStatus>();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const client = window.electron?.updates;
  useEffect(() => {
    let active = true;
    async function init() {
      try {
        if (!client) {
          setFailed(true);
          return;
        }
        const value = await client.status();
        if (!active) return;
        setStatus(value);
        if (value.automatic && !runtimeOptions.offline) {
          const updated = await client.check('startup');
          if (active) setStatus(updated);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setBusy(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [client]);
  const run = async (enabled?: boolean) => {
    if (!client || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      setStatus(
        await (enabled === undefined
          ? client.check('manual')
          : client.setAutomatic(enabled)),
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const [installMessage, setInstallMessage] = useState('');
  useEffect(() => {
    if (!client || busy || status?.transfer?.phase !== 'downloading')
      return undefined;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await client.status();
        if (active) setStatus(result);
      } catch {
        if (active) setFailed(true);
      }
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [busy, status, client]);

  const transfer = async (action: UpdateAction) => {
    if (!client || busy) return;
    setBusy(true);
    setFailed(false);
    setInstallMessage('');
    try {
      if (action === 'install') {
        const failure = await prepareInstall(async () =>
          setStatus(await client.transfer(action)),
        );
        if (failure) setInstallMessage(restartFailureMessage(failure));
      } else setStatus(await client.transfer(action));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return {
    status,
    busy,
    failed,
    run,
    supported: !!client,
    transfer,
    installMessage,
  };
}

type Updates = ReturnType<typeof useStudioUpdates>;
const tabs = {
  get api() {
    return tx('API 관리');
  },
  get theme() {
    return tx('테마');
  },
  get updates() {
    return tx('업데이트');
  },
  get feedback() {
    return tx('의견 보내기');
  },
};
type Tab = keyof typeof tabs;
const { offline } = runtimeOptions;

function ExternalButton({
  target,
  children,
  failed,
}: {
  target: StudioLink;
  children: string;
  failed: (error: boolean) => void;
}) {
  return (
    <button
      type="button"
      disabled={offline || !window.electron?.updates}
      data-link={target}
      onClick={async () => {
        try {
          failed(!(await window.electron.updates.open(target)));
        } catch {
          failed(true);
        }
      }}
    >
      {children} <span aria-hidden="true">↗</span>
    </button>
  );
}

function ReleasePanel({ updates }: { updates: Updates }) {
  const { status, busy, failed, run } = updates;
  const latest = status?.latest;
  const [linkFailed, setLinkFailed] = useState(false);
  // Only display text, never render release HTML or follow links in the body.
  const notes = latest?.notes.replace(/^#{1,6} +/gm, '').replace(/\*\*/g, '');
  return (
    <>
      <div className="settings-version">
        <div>
          <h3>
            {PRODUCT_NAME} {status?.current}
          </h3>
          <div role="status" data-testid="update-status">
            {busy && tx('처리 중…')}
            {!busy && latest && (
              <>
                {status.available ? tx('새 버전') : tx('최근 확인한 정식판')}{' '}
                {latest.version}
                {latest.version === status.current &&
                  !status.error &&
                  !offline &&
                  tx(' · 사용 중')}
              </>
            )}
            {!busy &&
              !latest &&
              !failed &&
              !status?.error &&
              tx('아직 새 버전을 확인하지 않았습니다.')}
          </div>
        </div>
        <button
          type="button"
          data-testid="check-update"
          disabled={offline || busy || !updates.supported}
          onClick={() => run()}
        >
          {tx('지금 확인')}
        </button>
      </div>
      <label className="nai-choice" htmlFor="auto-update-check">
        <input
          type="checkbox"
          id="auto-update-check"
          data-testid="auto-update-check"
          checked={!!status?.automatic}
          disabled={busy || !status || (offline && !status.automatic)}
          onChange={(e) => run(e.target.checked)}
        />
        {tx('앱 시작 시 하루 한 번 자동 확인')}
      </label>
      {status?.transfer ? (
        <UpdateDownload status={status} busy={busy} run={updates.transfer} />
      ) : (
        <p className="settings-hint">
          {tx(
            'GitHub에서 정식판 정보만 확인합니다. 다운로드와 설치는 직접 진행하세요.',
          )}
        </p>
      )}
      {updates.installMessage && <p role="alert">{updates.installMessage}</p>}
      {offline && (
        <p role="status">
          {tx(
            '오프라인 모드입니다. API 관리에서 온라인으로 전환한 뒤 확인하세요.',
          )}
        </p>
      )}
      {failed && (
        <p role="alert">
          {updates.supported
            ? tx('업데이트 정보를 읽지 못했습니다. 다시 시도해 주세요.')
            : tx('이 환경에서는 업데이트를 확인할 수 없습니다.')}
        </p>
      )}
      {!failed && status?.error && <p role="alert">{errors[status.error]}</p>}
      <div className="nai-actions">
        <ExternalButton target="latest" failed={setLinkFailed}>
          {tx('정식판 다운로드 페이지')}
        </ExternalButton>
        <ExternalButton target="history" failed={setLinkFailed}>
          {tx('전체 변경 내역')}
        </ExternalButton>
      </div>
      {linkFailed && (
        <p role="alert">
          {tx('브라우저를 열지 못했습니다. 다시 시도해 주세요.')}
        </p>
      )}
      {latest && (
        <section className="settings-notes">
          <h3>{tx('변경 내역 · {0}', latest.version)}</h3>
          <small>
            {tx(
              '마지막 확인 {0}',
              new Date(latest.checkedAt).toLocaleString(interfaceLanguage()),
            )}
          </small>
          <p>{notes || tx('이 버전의 변경 내역은 GitHub에서 확인하세요.')}</p>
        </section>
      )}
    </>
  );
}

function FeedbackPanel({ status }: { status: UpdateStatus | undefined }) {
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const info = status
    ? `${PRODUCT_NAME} ${status.current}\n${status.system}`
    : '';
  return (
    <>
      <h3>{tx('불편한 점이나 제안이 있나요?')}</h3>
      <p>
        {tx(
          'GitHub에서 새 이슈를 작성해 주세요. 어떤 작업을 하셨는지, 기대한 동작과 실제 결과가 어떻게 달랐는지 알려주시면 도움이 됩니다.',
        )}
      </p>
      <p className="settings-hint">
        {tx(
          '등록한 글은 공개됩니다. API 키와 개인 자료는 제외해 주세요. 앱에서 자동으로 첨부하는 정보는 없습니다.',
        )}
      </p>
      <div className="settings-version">
        <div>
          <h3>{tx('사용 환경')}</h3>
          <div data-testid="environment-info">
            {info || tx('사용 환경을 읽지 못했습니다.')}
          </div>
        </div>
        <button
          type="button"
          data-testid="copy-environment"
          disabled={!info}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(info);
              setMessage(tx('앱 버전과 운영체제 정보를 복사했습니다.'));
            } catch {
              setMessage(
                tx(
                  '복사하지 못했습니다. 위 내용을 선택해 Ctrl+C로 복사하세요.',
                ),
              );
            }
          }}
        >
          {tx('정보 복사')}
        </button>
      </div>
      <div className="nai-actions">
        <ExternalButton target="feedback" failed={setFailed}>
          {tx('GitHub에서 의견 작성')}
        </ExternalButton>
      </div>
      {message && <p role="status">{message}</p>}
      {failed && (
        <p role="alert">
          {tx('브라우저를 열지 못했습니다. 다시 시도해 주세요.')}
        </p>
      )}
      {offline && (
        <p role="status">
          {tx('오프라인 모드에서는 GitHub를 열 수 없습니다.')}
        </p>
      )}
    </>
  );
}

export default function StudioSettings({
  onClose,
  themePicker,
  languagePicker,
  updates,
  children,
}: {
  onClose: () => void;
  themePicker: ReactNode;
  languagePicker: ReactNode;
  updates: Updates;
  children: (busy: boolean, setBusy: (busy: boolean) => void) => ReactNode;
}) {
  const [tab, setTab] = useState<Tab>('api');
  const [networkBusy, setNetworkBusy] = useState(false);
  const locked = networkBusy || (updates.busy && tab === 'updates');
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const modal = dialog.current;
    modal?.showModal();
    // The initial connection check temporarily disables all navigation buttons.
    modal?.querySelector('h2')?.focus();
    return () => {
      if (modal?.open) modal.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="nai-auth studio-settings"
      tabIndex={-1}
      aria-labelledby="settings-title"
      data-testid="nai-auth-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!locked) onClose();
      }}
    >
      <header>
        <h2 id="settings-title" tabIndex={-1}>
          {tx('환경설정')}
        </h2>
        {languagePicker}
        <button
          type="button"
          onClick={onClose}
          disabled={locked}
          aria-label={tx('환경설정 닫기')}
        >
          {tx('닫기')}
        </button>
      </header>
      <nav aria-label={tx('환경설정 항목')}>
        {(Object.keys(tabs) as Tab[]).map((id) => (
          <button
            type="button"
            key={id}
            aria-pressed={tab === id}
            aria-label={
              id === 'updates' && updates.status?.available
                ? tx('업데이트 · 새 버전 있음')
                : undefined
            }
            disabled={locked}
            data-testid={
              id === 'theme' ? 'toggle-workspace-theme' : `settings-${id}`
            }
            onClick={() => {
              setTab(id);
              body.current?.scrollTo(0, 0);
            }}
          >
            {tabs[id]}
            {id === 'updates' && updates.status?.available && (
              <span className="studio-update-dot" aria-hidden="true" />
            )}
          </button>
        ))}
      </nav>
      <div className="settings-body" ref={body}>
        <div className="settings-api" hidden={tab !== 'api'}>
          {children(networkBusy, setNetworkBusy)}
        </div>
        {tab === 'theme' && themePicker}
        {tab === 'updates' && <ReleasePanel updates={updates} />}
        {tab === 'feedback' && <FeedbackPanel status={updates.status} />}
      </div>
    </dialog>
  );
}
