import { tx } from '../../interfaceLanguage';
import { useEffect, useState } from 'react';

export default function StudioMcpSettings() {
  const [settings, setSettings] = useState<{ enabled: boolean; config: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const api = window.electron?.studioMcp;
  useEffect(() => {
    let alive = true;
    api?.settings().then(value => { if (alive) setSettings(value); }).catch(() => {});
    return () => { alive = false; };
  }, [api]);
  if (!settings) return null;
  return (
    <details>
      <summary>{tx('AI 도구 연결 (MCP)')}</summary>
      <p>{tx('켜면 이 사용자 계정의 연결된 AI 도구가 현재 프로젝트의 씬·선별 정보를 읽고, 이번 연결에서 최대 6장을 생성할 수 있습니다. 생성 시 NovelAI 요금이 적용됩니다.')}</p>
      <button type="button" data-testid="mcp-toggle" aria-pressed={settings.enabled} disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMessage('');
          try { setSettings(await api.settings(!settings.enabled)); }
          catch { setMessage(tx('연결 설정을 변경하지 못했습니다.')); }
          finally { setBusy(false); }
        }}>{settings.enabled ? tx('AI 연결 끄기') : tx('AI 연결 켜기')}</button>
      {settings.enabled && <>
        <label>{tx('AI 클라이언트의 로컬 MCP 설정')}<textarea aria-label={tx('MCP 설정 JSON')} readOnly value={settings.config} onFocus={e => e.currentTarget.select()} />
        </label>
        <button type="button" data-testid="mcp-copy" onClick={async () => {
          try {
            await navigator.clipboard.writeText(settings.config);
            setMessage(tx('MCP 설정을 복사했습니다.'));
          } catch {
            setMessage(tx('설정 칸을 선택하고 Ctrl+C로 복사하세요.'));
          }
        }}>{tx('설정 복사')}</button>
      </>}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
