import { T, alpha, chrome, chromeBtn, chromeIconBtn, darkSurface, dot, radius, font } from '../../design/ui.js';
import Icon from './Icons.jsx';

// One line under the toolbar. Two uses:
// - a notice: something the recording does not cover (a frame, a new tab), dismissed with ×;
// - `tone="danger"`: the recording could not be saved. It stays until the save works and
//   carries the action that retries it;
// - `tone="accent"`: what this recording is doing (adding steps to an existing test).
export default function ToolbarNotice({ text, tone = 'info', actionLabel, onAction, actionBusy = false, onDismiss }) {
  if (!text) return null;
  const danger = tone === 'danger';
  const accent = danger ? T.status.danger.solid : tone === 'accent' ? chrome.accent : T.status.warning.solid;
  return (
    <div data-qa-extension="true" role={danger ? 'alert' : 'status'} style={{
      ...darkSurface({ r: radius.lg }),
      marginTop: '8px', width: 'max-content', maxWidth: '460px', minWidth: '260px',
      border: `1px solid ${alpha(accent, 0.45)}`,
      padding: '8px 8px 8px 12px', display: 'flex', alignItems: 'center', gap: '10px', userSelect: 'none',
      animation: 'qa-pop-in 160ms cubic-bezier(0.2, 0, 0, 1)',
    }}>
      <span aria-hidden="true" style={{ ...dot(accent, 8), boxShadow: `0 0 0 3px ${alpha(accent, 0.2)}` }} />
      <span style={{ color: chrome.text, fontSize: font.size.md, fontWeight: font.weight.medium, flex: 1, lineHeight: 1.45 }}>{text}</span>
      {actionLabel && (
        <button onClick={onAction} disabled={actionBusy} style={{
          ...chromeBtn({ solid: true }), height: '26px', fontWeight: font.weight.semibold,
          cursor: actionBusy ? 'default' : 'pointer', opacity: actionBusy ? 0.6 : 1,
        }}>{actionLabel}</button>
      )}
      {onDismiss && (
        <button onClick={onDismiss} title="Dismiss" aria-label="Dismiss" style={{ ...chromeIconBtn({ size: 24 }) }}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
}
