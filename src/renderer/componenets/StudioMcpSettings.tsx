import { interfaceLanguage, tx, type MessageKey } from '../../interfaceLanguage';
import type { StudioMcpCheck, StudioMcpSettings as McpSettings } from '../../main/studioMcp';
import { useEffect, useState } from 'react';

const checkMessages: Record<StudioMcpCheck, MessageKey> = {
  ready: '작업실 응답 정상 · 촬영 없이 로컬 연결을 확인했습니다.',
  save: '작업실 응답 정상 · 예약하려면 프로젝트를 먼저 저장하세요.',
  disabled: 'AI 연결이 꺼져 있습니다. 설정을 다시 열어 확인하세요.',
  helper: 'MCP 도구 파일이 없습니다. 작업실을 다시 설치하세요.',
  session: '연결 파일을 확인할 수 없습니다. AI 연결을 껐다 다시 켜세요.',
  unavailable: '작업실 응답을 확인하지 못했습니다. 잠시 후 다시 점검하세요.',
};

export default function StudioMcpSettings({ disabled }: { disabled: boolean }) {
  const [settings, setSettings] = useState<McpSettings>();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<StudioMcpCheck>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<MessageKey>();
  const api = window.electron?.studioMcp;
  useEffect(() => {
    let alive = true;
    api?.settings().then(value => { if (alive) setSettings(value); }).catch(() => {});
    const unsubscribe = api?.onActivity(activity => {
      setSettings(previous => previous?.enabled ? { ...previous, ...activity } : previous);
    });
    return () => { alive = false; unsubscribe?.(); };
  }, [api]);
  if (!settings) return null;
  const locked = disabled || busy || checking;
  return (
    <details>
      <summary>{tx('AI 도구 연결 (MCP)')}</summary>
      <p>{tx('켜면 이 사용자 계정의 연결된 AI 도구가 현재 프로젝트의 씬·선별 정보를 읽고, 이번 연결에서 최대 6장을 생성할 수 있습니다. 생성 시 NovelAI 요금이 적용됩니다.')}</p>
      <button type="button" data-testid="mcp-toggle" aria-pressed={settings.enabled} disabled={locked}
        onClick={async () => {
          setBusy(true);
          setMessage(undefined);
          setResult(undefined);
          try { setSettings(await api.settings(!settings.enabled)); }
          catch { setMessage('연결 설정을 변경하지 못했습니다.'); }
          finally { setBusy(false); }
        }}>{settings.enabled ? tx('AI 연결 끄기') : tx('AI 연결 켜기')}</button>
      {settings.enabled && <>
        {' '}
        <button type="button" data-testid="mcp-check" disabled={locked}
          onClick={async () => {
            setChecking(true);
            setResult(undefined);
            setMessage(undefined);
            try { setResult(await api.check()); }
            catch { setResult('unavailable'); }
            finally { setChecking(false); }
          }}>{checking ? tx('점검 중…') : tx('연결 점검')}</button>
        <p data-testid="mcp-allowance">{tx('연결 허용됨 · AI 촬영 가능 {0}장', settings.remainingShots)}</p>
        <p data-testid="mcp-activity" style={{ overflowWrap: 'anywhere' }}>
          {settings.lastRequestAt
            ? tx('마지막 외부 요청 {0}', new Date(settings.lastRequestAt).toLocaleTimeString(interfaceLanguage()))
            : tx('아직 외부 요청이 없습니다. AI 도구에서 workspace_status를 호출해 보세요.')}
        </p>
        {result && <p role="status" data-testid="mcp-check-result">{tx(checkMessages[result])}</p>}
        <label>{tx('AI 클라이언트의 로컬 MCP 설정')}<textarea aria-label={tx('MCP 설정 JSON')} readOnly value={settings.config} onFocus={e => e.currentTarget.select()} />
        </label>
        <button type="button" data-testid="mcp-copy" onClick={async () => {
          try {
            await navigator.clipboard.writeText(settings.config);
            setMessage('MCP 설정을 복사했습니다.');
          } catch {
            setMessage('설정 칸을 선택하고 Ctrl+C로 복사하세요.');
          }
        }}>{tx('설정 복사')}</button>
      </>}
      {message && <p role="status">{tx(message)}</p>}
    </details>
  );
}
