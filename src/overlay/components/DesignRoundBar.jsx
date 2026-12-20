import { chrome, chromeBtn, darkSurface, darkBadge, radius, font } from '../../design/ui.js';
import Icon from './Icons.jsx';

// The one instruction while the parts of the page are clicked for the ticked Figma
// designs, one design after the other (content/index.js `startDesignRound`):
//   Design 2 of 3 · 2 parts chosen
//   Click every part of the page that “Primary button” shows. Click one again to take it out.
//   [Next: “Footer”]  [Take the part around it]  [Skip this one]  [Cancel]
// "Next" saves the design's check with the parts chosen; the last design's button is "Done".
const short = (name) => (name && name.length > 26 ? `${name.slice(0, 25)}…` : name);

export default function DesignRoundBar({ round, onNext, onSkip, onWider, onWiderPreview, onCancel }) {
  if (!round) return null;
  const { index, total, name, count, nextName, saved, canWiden } = round;
  const last = index + 1 >= total;
  const can = count > 0;
  return (
    <div data-qa-extension="true" data-qa-design-round role="status" style={{
      ...darkSurface({ r: radius.lg }),
      marginTop: '6px', width: 'max-content', maxWidth: 'min(520px, calc(100vw - 16px))', boxSizing: 'border-box',
      padding: '8px 8px 8px 12px', display: 'flex', flexDirection: 'column', gap: '8px', userSelect: 'none',
      animation: 'qa-pop-in 160ms cubic-bezier(0.2, 0, 0, 1)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span aria-hidden="true" style={{ color: chrome.accentText, display: 'flex', flexShrink: 0 }}><Icon name="target" size={12} /></span>
        <span style={{ color: chrome.muted, fontSize: font.size.sm, fontWeight: font.weight.medium }}>{total > 1 ? `Design ${index + 1} of ${total}` : 'Design check'}</span>
        <span style={{ ...darkBadge(can ? 'success' : 'neutral') }}>{count === 1 ? '1 part chosen' : `${count} parts chosen`}</span>
        {saved > 0 && <span style={{ color: chrome.muted, fontSize: font.size.sm }}>{saved} saved</span>}
      </div>
      <div style={{ color: chrome.text, fontSize: font.size.sm, fontWeight: font.weight.medium, lineHeight: 1.45 }}>
        Click every part of the page that “{name}” shows. Click one again to take it out.
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        <button data-qa-design-next onClick={onNext} disabled={!can} title={can ? '' : 'Click a part of the page first, or skip this design'}
          style={{ ...chromeBtn({ solid: true }), height: '28px', padding: '0 12px', fontWeight: font.weight.semibold, whiteSpace: 'nowrap', opacity: can ? 1 : 0.5, cursor: can ? 'pointer' : 'default' }}>
          {last ? 'Done' : `Next: “${short(nextName)}”`}
        </button>
        {/* A click takes the innermost thing (the picture in a card): this takes the card. */}
        {canWiden && (
          <button data-qa-design-wider onClick={onWider} onMouseEnter={() => onWiderPreview?.(true)} onMouseLeave={() => onWiderPreview?.(false)} onFocus={() => onWiderPreview?.(true)} onBlur={() => onWiderPreview?.(false)}
            title="Take the part around the one you clicked last, for a whole card or row: the dashed outline shows which. Press again for the next bigger part."
            style={{ ...chromeBtn(), height: '28px', border: `1px solid ${chrome.borderStrong}`, color: chrome.text, background: chrome.raised, whiteSpace: 'nowrap' }}>Take the part around it</button>
        )}
        {total > 1 && (
          <button data-qa-design-skip onClick={onSkip} style={{ ...chromeBtn(), height: '28px', border: `1px solid ${chrome.borderStrong}`, color: chrome.text, background: chrome.raised, whiteSpace: 'nowrap' }}>Skip this one</button>
        )}
        <button data-qa-design-cancel onClick={onCancel} style={{ ...chromeBtn(), height: '28px', color: chrome.muted, whiteSpace: 'nowrap' }}>{saved > 0 ? 'Skip the rest' : 'Cancel'}</button>
      </div>
    </div>
  );
}
