import { tx } from '../../interfaceLanguage';
import { useId, useState } from 'react';

export default function QuickDelete({
  name, disabled, onDelete, warning,
}: {
  name: string;
  disabled: boolean;
  onDelete: () => void;
  warning?: () => string;
}) {
  const [armed, setArmed] = useState(false);
  const warningId = useId();
  const message = armed && warning?.();
  return (
    <span className="quick-delete">
      <button
        type="button"
        className="quick-delete-button"
        data-confirming={armed}
        aria-label={name + (armed ? tx(' 삭제 확인') : tx(' 바로 삭제'))}
        aria-describedby={message ? warningId : undefined}
        title={name + tx(' 삭제')}
        disabled={disabled}
        onBlur={() => setArmed(false)}
        onKeyDown={event => {
          if (armed && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setArmed(false);
          }
        }}
        onClick={event => {
          if (armed) {
            setArmed(false);
            onDelete();
          } else {
            event.currentTarget.focus();
            setArmed(true);
          }
        }}
      >{armed ? tx('삭제?') : '×'}</button>
      {message && <small role="status" id={warningId}>{message}</small>}
    </span>
  );
}
