import React from 'react';
import { T, alpha, chrome, fontStack, monoStack, radius, font, darkSurface, chromeBtn, chromeIconBtn } from '../../design/ui.js';
import Icon from './Icons.jsx';
import PartList, { linkButtonStyle } from './PartList.jsx';

// "Looks the same as last time": which part of the page the test keeps a picture of (the
// whole page as the window shows it, or a part chosen in the clicked element's parent
// chain), the parts of it that change every time and are left out of the picture, and how
// strict the comparison is. The first run takes the picture; later runs compare with it.
//
// props: scope 'page' | 'part', levels/shown/selected (when a part was clicked), strictness,
// ignore [{ label, selector }], pickingIgnore, handlers onSelect, onHover, onShowAll,
// onWholePage, onStrictness, onPickIgnore, onRemoveIgnore, onAdd, onClose.
const STRICT = [
  { value: 'normal', label: 'Normal', hint: 'Tiny differences nobody would see are allowed.' },
  { value: 'exact', label: 'Exact', hint: 'Nothing at all may differ, not even one dot.' },
  { value: 'loose', label: 'Loose', hint: 'Small differences are allowed, for example a letter drawn a little wider.' },
];

export default function LooksPanel({ scope, levels, shown, selected, strictness, ignore, pickingIgnore, preview = null, previewNote = '', onSelect, onHover, onShowAll, onWholePage, onStrictness, onPickIgnore, onRemoveIgnore, onAdd, onClose }) {
  const hasPart = levels.length > 0;
  return (
    <div data-qa-extension="true" style={panelStyle} role="dialog" aria-label="Looks the same as last time: choose the part of the page to keep a screenshot of">
      <div style={headerStyle}>
        <span style={{ fontWeight: font.weight.semibold, fontSize: font.size.base, color: chrome.text, letterSpacing: '-0.01em' }}>Looks the same as last time</span>
        <button type="button" onClick={onClose} title="Close without adding" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
      </div>

      <div style={bodyStyle}>
        {/* Said first: the first run of this check cannot fail, it only keeps the screenshot. */}
        <div data-testid="looks-first" style={{ ...noteStyle, marginTop: 0, marginBottom: '10px' }}>The first run only keeps a screenshot. Runs after it compare with that one and fail when it looks different.</div>
        <div style={sectionTitleStyle}>What should keep its look?</div>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: font.size.sm, color: chrome.text, padding: '4px 0' }}>
          <input type="radio" name="qa-looks-scope" checked={scope === 'page'} onChange={onWholePage} style={radioStyle} />
          The page, as the window shows it
        </label>
        {hasPart && (
          <>
            <div style={{ fontSize: font.size.xs, color: chrome.muted, margin: '2px 0 6px' }}>Or only a part of it:</div>
            <div style={{ opacity: scope === 'part' ? 1 : 0.75 }}>
              <PartList levels={levels} shown={shown} selected={scope === 'part' ? selected : -1} onSelect={onSelect} onHover={onHover} onShowAll={onShowAll} />
            </div>
          </>
        )}
        {!hasPart && <div style={{ fontSize: font.size.xs, color: chrome.muted, margin: '2px 0 6px' }}>Click a part of the page to keep a screenshot of that part alone: a smaller screenshot changes for fewer reasons.</div>}

        <div style={{ ...sectionTitleStyle, marginTop: '14px' }}>What will be compared</div>
        {/* The picture is drawn by the content script inside a closed shadow root on this
            placeholder (content/index.js showLooksPreview): the page's own script must not
            be able to read a picture of everything the tab shows. */}
        <div id="qa-looks-preview" role="img" aria-label="What a run will compare, as the page looks now" style={{ display: preview ? 'block' : 'none', border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.md, background: T.neutral[0], minHeight: '20px', overflow: 'hidden' }} />
        {!preview && <div style={{ fontSize: font.size.xs, color: chrome.muted }}>{previewNote || 'Taking a look…'}</div>}
        {preview && <div style={{ fontSize: font.size.xs, color: chrome.muted, marginTop: '4px', lineHeight: 1.45 }}>{previewNote || 'As the page looks now. A run takes its own screenshot, in its own browser.'}</div>}

        <div style={{ ...sectionTitleStyle, marginTop: '14px' }}>Parts that change every time</div>
        <div style={{ fontSize: font.size.xs, color: chrome.muted, lineHeight: 1.45, marginBottom: '6px' }}>A date, a clock, an avatar, an advertisement: left out of the screenshot, so they cannot fail the check.</div>
        {ignore.map((part, i) => (
          <div key={`${part.selector}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '3px 0', fontSize: font.size.sm, color: chrome.text }}>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={part.selector}>{part.label}</span>
            <button type="button" onClick={() => onRemoveIgnore(i)} style={linkButtonStyle}>Keep it in</button>
          </div>
        ))}
        <button type="button" onClick={onPickIgnore} style={{ ...secondaryButtonStyle, marginTop: '4px', ...(pickingIgnore ? { borderColor: chrome.accent, color: chrome.accentText } : {}) }}>
          {pickingIgnore ? 'Now click that part on the page…' : 'Leave a part out…'}
        </button>

        <div style={{ ...sectionTitleStyle, marginTop: '14px' }}>How strict</div>
        <select value={strictness} onChange={e => onStrictness(e.target.value)} aria-label="How strict the comparison is" style={selectStyle}>
          {STRICT.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <div style={{ fontSize: font.size.xs, color: chrome.muted, marginTop: '4px' }}>{(STRICT.find(s => s.value === strictness) || STRICT[0]).hint}</div>

        <div style={noteStyle}>
          A screenshot is kept once for each place the test runs in (a Mac does not draw letters the way the cloud does). When a later run looks different, its page shows both screenshots and you say whether the new one is right.
        </div>
      </div>

      <div style={footerStyle}>
        <span style={{ fontSize: font.size.sm, color: chrome.muted }}>{scope === 'page' ? 'The whole page' : 'One part'}{ignore.length ? `, ${ignore.length} left out` : ''}</span>
        <span style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={onClose} style={secondaryButtonStyle}>Cancel</button>
          <button type="button" onClick={onAdd} style={primaryButtonStyle}>Add check</button>
        </span>
      </div>
    </div>
  );
}

const panelStyle = {
  ...darkSurface({ r: radius.xl }),
  position: 'fixed', right: '12px', top: '56px', maxHeight: 'calc(100vh - 116px)', width: '340px', maxWidth: 'calc(100vw - 24px)',
  display: 'flex', flexDirection: 'column', overflow: 'hidden',
  zIndex: 2147483646, pointerEvents: 'auto', fontFamily: fontStack,
};
const headerStyle = { padding: '0 8px 0 14px', height: '48px', borderBottom: `1px solid ${chrome.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 };
const bodyStyle = { flex: 1, overflowY: 'auto', padding: '12px 14px' };
const sectionTitleStyle = { fontSize: font.size.sm, fontWeight: font.weight.semibold, color: chrome.text, marginBottom: '6px' };
const radioStyle = { width: '14px', height: '14px', margin: 0, accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'radio', cursor: 'pointer' };
const selectStyle = { width: 'auto', height: '28px', background: chrome.deep, color: T.neutral[200], border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.sm, fontSize: font.size.sm, padding: '0 6px' };
const noteStyle = { marginTop: '14px', padding: '8px 10px', borderRadius: radius.md, background: alpha(T.neutral[0], 0.04), border: `1px solid ${chrome.border}`, fontSize: font.size.xs, color: chrome.muted, lineHeight: 1.5, fontFamily: fontStack };
const footerStyle = { padding: '10px 12px', borderTop: `1px solid ${chrome.border}`, background: chrome.raised, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexShrink: 0 };
const primaryButtonStyle = { ...chromeBtn({ solid: true }), height: '30px', padding: '0 12px', fontWeight: font.weight.semibold, boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}` };
const secondaryButtonStyle = { ...chromeBtn(), height: '30px', padding: '0 12px', color: chrome.text, border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03) };
void monoStack;
