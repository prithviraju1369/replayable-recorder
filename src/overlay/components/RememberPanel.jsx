import React, { useState, useMemo } from 'react';
import { T, alpha, chrome, fontStack, monoStack, radius, font, darkSurface, chromeBtn, chromeIconBtn } from '../../design/ui.js';
import { rememberFrom } from '../../replay/elementFacts.js';
import { nameProblem, normalizeName } from '../../recorder/remember.js';
import Icon from './Icons.jsx';
import PartList from './PartList.jsx';

// "Remember a value…": after a click, the person chooses WHICH PART holds the value, WHAT
// of it to keep (its text, what a field holds, one part of the text) and the NAME later
// steps use. The value it would keep now is shown as they choose. The content script owns
// the elements; this panel gets their words and the chosen part's facts.
//
// props: levels, shown, selected (PartList), facts (the chosen part's), parts
// [{ part, pattern }] (pieces of its text worth keeping alone), suggestedName(part|null),
// taken (names this recording already uses), handlers onSelect, onHover, onShowAll,
// onAdd({ name, from, pattern }), onClose.
const lowerFirst = (t) => (typeof t === 'string' && /^(The|A|An) /.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);

export default function RememberPanel({ levels, shown, selected, facts, parts = [], suggestedName, taken = [], onSelect, onHover, onShowAll, onAdd, onClose }) {
  const holdsValue = facts?.valueKind === 'field' || facts?.valueKind === 'option';
  const secret = facts?.valueKind === 'secret';
  const [from, setFrom] = useState(holdsValue ? 'value' : 'text');
  // 'all' | index into parts | 'custom'
  const [keep, setKeep] = useState('all');
  const [custom, setCustom] = useState('');
  const pattern = keep === 'all' ? null : keep === 'custom' ? custom.trim() || null : parts[keep]?.pattern || null;
  const [name, setName] = useState(() => suggestedName(null));
  const [nameTouched, setNameTouched] = useState(false);

  const got = useMemo(() => rememberFrom({ name: 'X', from, pattern }, facts || {}), [from, pattern, facts]);
  const problem = nameProblem(name, taken);
  const level = levels[selected];

  const chooseKeep = (v) => {
    const next = v === 'all' || v === 'custom' ? v : Number(v);
    setKeep(next);
    if (next === 'custom' && !custom && parts[0]) setCustom(parts[0].pattern);
    // The name follows the choice until the person types one.
    if (!nameTouched) setName(suggestedName(typeof next === 'number' ? parts[next]?.part : null));
  };

  return (
    <div data-qa-extension="true" style={panelStyle} role="dialog" aria-label="Remember a value: choose the part, what to keep and its name">
      <div style={headerStyle}>
        <span style={{ fontWeight: font.weight.semibold, fontSize: font.size.base, color: chrome.text, letterSpacing: '-0.01em' }}>Remember a value…</span>
        <button type="button" onClick={onClose} title="Close without remembering" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
      </div>

      <div style={bodyStyle}>
        <div style={sectionTitleStyle}>Which part holds the value?</div>
        <PartList levels={levels} shown={shown} selected={selected} onSelect={onSelect} onHover={onHover} onShowAll={onShowAll} />

        <div style={{ ...sectionTitleStyle, marginTop: '16px' }}>What to keep from {lowerFirst(level ? level.title : 'it')}?</div>
        {secret && <div style={noteStyle}>A password field is never read, so there is nothing to remember here.</div>}
        {!secret && (
          <>
            {holdsValue && (
              <div style={{ display: 'flex', gap: '12px', marginBottom: '8px' }}>
                <label style={radioLabelStyle}><input type="radio" name="qa-remember-from" checked={from === 'value'} onChange={() => { setFrom('value'); setKeep('all'); }} style={radioInputStyle} /> {facts.valueKind === 'option' ? 'The chosen option' : 'What the field holds'}</label>
                <label style={radioLabelStyle}><input type="radio" name="qa-remember-from" checked={from === 'text'} onChange={() => setFrom('text')} style={radioInputStyle} /> The text it shows</label>
              </div>
            )}
            {from === 'text' && (
              <select value={String(keep)} onChange={e => chooseKeep(e.target.value)} aria-label="How much of the text to keep" style={{ ...selectStyle, width: '100%' }}>
                <option value="all">All of its text</option>
                {parts.map((p, i) => <option key={p.part} value={String(i)}>Only “{p.part}”</option>)}
                <option value="custom">A part, by a pattern I write…</option>
              </select>
            )}
            {from === 'text' && keep === 'custom' && (
              <input value={custom} onChange={e => setCustom(e.target.value)} placeholder="Order #(\S+)   (the part in brackets is kept)" aria-label="Pattern for the part to keep" style={{ ...inputStyle, fontFamily: monoStack, marginTop: '6px' }} />
            )}
            {from === 'text' && typeof keep === 'number' && <div style={{ ...hintStyle, fontFamily: monoStack }}>{parts[keep]?.pattern}</div>}

            <div style={{ ...previewStyle, borderColor: got.ok ? alpha(T.status.success.solid, 0.5) : alpha(T.status.danger.solid, 0.5) }}>
              <div style={{ fontSize: '10.5px', color: chrome.muted, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '2px' }}>Value now</div>
              {got.ok
                ? <div style={{ color: chrome.text, wordBreak: 'break-word' }}>“{got.value.length > 200 ? `${got.value.slice(0, 199)}…` : got.value}”</div>
                : <div style={{ color: T.status.danger.dark.fg }}>Nothing to remember: {got.reason}</div>}
              <div style={hintStyle}>Each run remembers whatever is there then.</div>
            </div>

            <div style={{ ...sectionTitleStyle, marginTop: '16px' }}>Its name</div>
            <input value={name} onChange={e => { setNameTouched(true); setName(normalizeName(e.target.value) || e.target.value.toUpperCase()); }} aria-label="Name of the remembered value" spellCheck={false} style={{ ...inputStyle, fontFamily: monoStack }} />
            {problem ? <div style={{ ...hintStyle, color: T.status.danger.dark.fg }}>{problem}</div>
              : <div style={hintStyle}>Later steps use it as <span style={{ fontFamily: monoStack, color: chrome.text }}>{`{{${name}}}`}</span>. Typing the same value while recording puts the name in by itself.</div>}
          </>
        )}
      </div>

      <div style={footerStyle}>
        <span style={{ fontSize: font.size.sm, color: chrome.muted }}>{got.ok && !problem ? 'Saved as a step of the test' : ''}</span>
        <span style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={onClose} style={secondaryButtonStyle}>Cancel</button>
          <button type="button" disabled={secret || !got.ok || !!problem} onClick={() => onAdd({ name, from, pattern, valueNow: got.value })} style={{ ...primaryButtonStyle, opacity: !secret && got.ok && !problem ? 1 : 0.5 }}>Remember</button>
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
const headerStyle = {
  padding: '0 8px 0 14px', height: '48px', borderBottom: `1px solid ${chrome.border}`,
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0,
};
const bodyStyle = { flex: 1, overflowY: 'auto', padding: '12px 14px', fontSize: font.size.sm };
const sectionTitleStyle = { fontSize: font.size.sm, fontWeight: font.weight.semibold, color: chrome.text, marginBottom: '8px' };
const noteStyle = { fontSize: font.size.sm, color: chrome.muted, padding: '4px 0' };
const hintStyle = { fontSize: font.size.xs, color: chrome.subtle, marginTop: '4px', wordBreak: 'break-word' };
const radioLabelStyle = { display: 'flex', alignItems: 'center', gap: '6px', color: chrome.text, cursor: 'pointer', fontSize: font.size.sm };
const radioInputStyle = { width: '14px', height: '14px', minWidth: 0, margin: 0, padding: 0, flex: '0 0 auto', accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'radio', cursor: 'pointer' };
const selectStyle = { width: 'auto', height: '28px', background: chrome.deep, color: T.neutral[200], border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.sm, fontSize: '12px', padding: '0 6px' };
const inputStyle = { height: '28px', width: '100%', boxSizing: 'border-box', background: chrome.deep, border: `1px solid ${chrome.borderStrong}`, color: T.neutral[200], padding: '0 8px', borderRadius: radius.sm, fontSize: '12px', outline: 'none', fontFamily: fontStack };
const previewStyle = { marginTop: '10px', padding: '8px 10px', border: '1px solid', borderRadius: radius.md, background: alpha(T.neutral[0], 0.03), fontSize: font.size.sm };
const footerStyle = { padding: '10px 12px', borderTop: `1px solid ${chrome.border}`, background: chrome.raised, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexShrink: 0 };
const primaryButtonStyle = { ...chromeBtn({ solid: true }), height: '30px', padding: '0 12px', fontWeight: font.weight.semibold, boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}` };
const secondaryButtonStyle = { ...chromeBtn(), height: '30px', padding: '0 12px', color: chrome.text, border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03) };
