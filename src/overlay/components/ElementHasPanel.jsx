import React, { useState, useMemo } from 'react';
import { T, alpha, chrome, fontStack, monoStack, radius, font, darkSurface, chromeBtn, chromeIconBtn, tabular, transition } from '../../design/ui.js';
import { evaluateElementRule, ruleWords } from '../../replay/elementFacts.js';
import { DATE_OPS, OPS_WITHOUT_EXPECTED } from '../../replay/valueCompare.js';
import { fillRemembered } from '../../recorder/remember.js';
import { COMPARE_CHOICES, EXPECTED_HINT } from './compareChoices.js';
import Icon from './Icons.jsx';
import PartList, { linkButtonStyle } from './PartList.jsx';

// "Element has…", suggestions first (owner's review 2026-11-28: the panel listed the
// page's own structure and some twenty facts, most of them for a developer, and a person
// who wanted "the price says $29.99" could not find their line).
//   1. "You clicked": the part in the words a person sees (“$29.99”, the button “Add to
//      cart”). "Not this part?" opens the list of what it sits inside, for the rare time
//      the click took the wrong one.
//   2. "What should be true?": only the few checks that fit what was clicked (what it
//      says, what it holds, whether it can be clicked, that it is shown), each a sentence.
//   3. "More checks": how it looks, names from the site's code, how many like it, the
//      keyboard. Closed until asked for.
// Every ticked line shows at once whether it is true on the page now; a line that is NOT
// true now is said so above the button, which then reads "Add anyway". The content script
// owns the elements; this panel only gets their words.
//
// props: subject (the chosen part in plain words), levels [{ title, clicked, meaningful }],
// shown { indexes, hidden }, selected (index into levels), options [{ id, group, text,
// note?, tech?, rule }] of the chosen part, top (ids of the options offered first), facts
// (for the live result), remembered ({ NAME: value }), handlers onSelect, onHover,
// onShowAll, onAdd(rules), onClose.
const MORE_GROUPS = [
  { id: 'also', title: 'More about it', note: '' },
  { id: 'looks', title: 'How it looks', note: 'Colour, letter size and boldness: for design checks.' },
  { id: 'code', title: 'Names in the site\'s code', note: 'Style names and hidden labels: for developers.' },
  { id: 'count', title: 'How many like it', note: '' },
  { id: 'focus', title: 'Keyboard', note: '' },
];
const moreGroupOf = (o) => (o.group === 'looks' ? (/^class:/.test(o.id) ? 'code' : 'looks') : o.group === 'details' ? 'code' : o.group === 'count' ? 'count' : o.group === 'focus' ? 'focus' : 'also');

export default function ElementHasPanel({ side = 'right', onSide = () => {}, subject = '', levels, shown, selected, options, top = [], facts, remembered = {}, onSelect, onHover, onShowAll, onAdd, onClose }) {
  // Ticked facts by option id, each with the rule as edited ("says" → "contains", a count's number).
  const [ticked, setTicked] = useState({});
  const [absent, setAbsent] = useState([]);      // styles that must NOT be there, typed by the person
  const [absentDraft, setAbsentDraft] = useState('');
  const [showParts, setShowParts] = useState(selected !== 0);   // a bigger part was chosen: the list stays open
  const [showMore, setShowMore] = useState(false);

  const rules = useMemo(() => [
    ...options.filter(o => ticked[o.id]).map(o => ticked[o.id]),
    ...absent.map(name => ({ kind: 'class', name, present: false })),
  ], [options, ticked, absent]);

  const toggle = (o) => setTicked(prev => { const next = { ...prev }; if (next[o.id]) delete next[o.id]; else next[o.id] = { ...o.rule }; return next; });
  const change = (id, patch) => setTicked(prev => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  const addAbsent = () => {
    const name = absentDraft.trim().replace(/^\./, '');
    if (!name || /\s/.test(name) || absent.includes(name)) return;
    setAbsent([...absent, name]);
    setAbsentDraft('');
  };

  const rememberedNames = Object.keys(remembered);
  // A rule that names a remembered value is tried with the value it has in this recording.
  const liveOf = (rule) => evaluateElementRule(typeof rule.value === 'string' && rule.value.includes('{{') ? { ...rule, value: fillRemembered(rule.value, remembered) } : rule, facts);
  // Another way to compare: a date comparison carries how this page writes its dates, the
  // ones that need no expected value drop it. A pattern typed by hand is no longer the example's.
  const changeOp = (o, op) => {
    const base = { ...ticked[o.id], op };
    delete base.like;
    if (DATE_OPS.includes(op) && o.dateOrder) base.dateOrder = o.dateOrder; else delete base.dateOrder;
    if (OPS_WITHOUT_EXPECTED.includes(op)) delete base.value; else if (base.value == null) base.value = o.rule.value ?? '';
    setTicked(prev => ({ ...prev, [o.id]: base }));
  };

  const topRows = top.map(id => options.find(o => o.id === id)).filter(Boolean);
  const rest = options.filter(o => !top.includes(o.id));
  const notNow = rules.filter(r => { const live = liveOf(r); return live && !live.passed; }).length;

  const factRow = (o) => {
    const rule = ticked[o.id];
    const live = rule ? liveOf(rule) : null;
    const edited = rule && JSON.stringify(rule) !== JSON.stringify(o.rule);
    // The comparison of what it says or holds can be changed; a number rule and a pattern made by example are as they are.
    const compares = rule && (rule.kind === 'text' || rule.kind === 'value') && (o.id === 'text' || o.id === 'value' || edited);
    return (
      <div key={o.id} style={{ ...factRowStyle, ...(compares ? { flexWrap: 'wrap' } : {}) }}>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', flex: 1, minWidth: 0 }}>
          <input type="checkbox" checked={!!rule} onChange={() => toggle(o)} style={checkboxStyle} />
          {o.swatch && <span aria-hidden="true" style={{ width: '12px', height: '12px', borderRadius: '3px', background: o.swatch, border: `1px solid ${chrome.borderStrong}`, flexShrink: 0, marginTop: '3px' }} />}
          <span style={{ minWidth: 0 }}>
            <span style={{ color: chrome.text, wordBreak: 'break-word' }}>{edited ? `It ${ruleWords(rule)}` : o.text}</span>
            {o.note && !edited && <span style={{ color: chrome.subtle, fontSize: font.size.xs }}>{'  '}({o.note})</span>}
            {o.tech && <span style={techStyle}>{o.tech}</span>}
          </span>
        </label>
        {compares && (
          <span style={{ display: 'flex', gap: '4px', alignItems: 'center', flexBasis: '100%', paddingLeft: '22px', order: 3 }}>
            <select value={rule.op} onChange={e => changeOp(o, e.target.value)} aria-label="How it should compare" style={selectStyle}>
              {COMPARE_CHOICES.map(([op, words]) => <option key={op} value={op}>{words}</option>)}
            </select>
            {!OPS_WITHOUT_EXPECTED.includes(rule.op) && <input value={rule.value ?? ''} onChange={e => change(o.id, { value: e.target.value })} placeholder={EXPECTED_HINT[rule.op] || 'what you expect'} aria-label="What you expect" style={{ ...smallInputStyle, flex: 1, minWidth: 0 }} />}
          </span>
        )}
        {rule && rule.kind === 'attribute' && (
          <span style={{ display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0 }}>
            <select value={rule.op} onChange={e => change(o.id, { op: e.target.value, ...(e.target.value === 'equals' ? { value: o.rule.value } : {}) })} aria-label="How it should match" style={selectStyle}>
              {o.rule.op !== 'exists' && <option value="equals">is exactly</option>}
              {o.rule.op !== 'exists' && <option value="contains">contains</option>}
              <option value="exists">is set</option>
              <option value="notExists">is not set</option>
            </select>
            {rule.op === 'contains' && <input value={rule.value ?? ''} onChange={e => change(o.id, { value: e.target.value })} aria-label="Text it should contain" style={{ ...smallInputStyle, width: '90px' }} />}
          </span>
        )}
        {rule && rule.kind === 'count' && (
          <span style={{ display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0 }}>
            <select value={rule.op} onChange={e => change(o.id, { op: e.target.value })} aria-label="How many" style={selectStyle}>
              <option value="equals">exactly</option>
              <option value="gte">at least</option>
              <option value="lte">at most</option>
            </select>
            <input type="number" min="0" value={rule.value} onChange={e => change(o.id, { value: Math.max(0, Number(e.target.value) || 0) })} aria-label="Number" style={{ ...smallInputStyle, width: '52px' }} />
          </span>
        )}
        {live && <span style={{ fontSize: '10.5px', flexShrink: 0, color: live.passed ? T.status.success.dark.fg : T.status.danger.dark.fg }} title={live.passed ? 'True on the page now' : `Not true now: ${live.actual}`}>{live.passed ? '✓ true now' : '✗ not now'}</span>}
      </div>
    );
  };

  return (
    <div data-qa-extension="true" style={{ ...panelStyle, ...(side === 'left' ? { right: 'auto', left: '12px' } : {}) }} role="dialog" aria-label="Check this: what should be true of it">
      <div style={headerStyle}>
        <span style={{ fontWeight: font.weight.semibold, fontSize: font.size.base, color: chrome.text, letterSpacing: '-0.01em' }}>Check this part</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
          <button type="button" onClick={onSide} title="Move this panel to the other side of the page" aria-label="Move this panel to the other side of the page" style={{ ...chromeIconBtn(), fontSize: '13px' }}>{side === 'left' ? '→' : '←'}</button>
          <button type="button" onClick={onClose} title="Close without adding" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
        </span>
      </div>

      <div style={bodyStyle}>
        <div style={{ fontSize: font.size.xs, color: chrome.muted, marginBottom: '2px' }}>You clicked</div>
        <div data-testid="clicked-subject" style={{ fontSize: font.size.base, fontWeight: font.weight.semibold, color: chrome.text, wordBreak: 'break-word', lineHeight: 1.35 }}>{subject || 'this part of the page'}</div>
        <div style={{ marginTop: '4px' }}>
          <button type="button" onClick={() => setShowParts(v => !v)} aria-expanded={showParts} style={linkButtonStyle}>{showParts ? 'Hide the other parts' : 'Not this part? Choose a bigger one'}</button>
        </div>
        {showParts && (
          <div style={{ marginTop: '8px' }}>
            <div style={{ fontSize: font.size.xs, color: chrome.muted, marginBottom: '4px' }}>What you clicked and what it sits inside. Point at a line to see it outlined on the page.</div>
            <PartList levels={levels} shown={shown} selected={selected} onSelect={onSelect} onHover={onHover} onShowAll={onShowAll} />
          </div>
        )}

        <div style={{ ...sectionTitleStyle, marginTop: '16px' }}>What should be true?</div>
        {rememberedNames.length > 0 && <div style={{ fontSize: font.size.xs, color: chrome.subtle, padding: '0 0 4px' }}>Remembered in this test: {rememberedNames.map(n => `{{${n}}}`).join(', ')}. Use one in what you expect.</div>}
        {topRows.length === 0 && <div style={{ fontSize: font.size.xs, color: chrome.subtle }}>Nothing to suggest for this part. Look under “More checks”.</div>}
        {topRows.map(factRow)}

        <div style={{ marginTop: '14px' }}>
          <button type="button" onClick={() => setShowMore(v => !v)} aria-expanded={showMore} style={linkButtonStyle}>{showMore ? 'Fewer checks' : 'More checks: how it looks, names in the site\'s code, how many like it'}</button>
        </div>
        {showMore && MORE_GROUPS.map(g => {
          const rows = rest.filter(o => moreGroupOf(o) === g.id);
          if (!rows.length && g.id !== 'code') return null;
          return (
            <div key={g.id} style={{ marginTop: '12px' }}>
              <div style={groupTitleStyle}>{g.title}</div>
              {g.note && <div style={{ fontSize: font.size.xs, color: chrome.subtle, padding: '0 0 4px' }}>{g.note}</div>}
              {rows.map(factRow)}
              {g.id === 'code' && (
                <>
                  {absent.map(name => (
                    <div key={name} style={factRowStyle}>
                      <span style={{ flex: 1, color: chrome.text }}>Does not have style “{name}”</span>
                      <button type="button" onClick={() => setAbsent(absent.filter(n => n !== name))} aria-label={`Remove: does not have style ${name}`} style={chromeIconBtn({ size: 22 })}><Icon name="close" size={11} /></button>
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
                    <input value={absentDraft} onChange={e => setAbsentDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addAbsent(); } }} placeholder="Must not have a style… (e.g. is-loading)" aria-label="A style this part must not have" style={{ ...smallInputStyle, flex: 1 }} />
                    <button type="button" onClick={addAbsent} disabled={!absentDraft.trim()} style={{ ...secondaryButtonStyle, opacity: absentDraft.trim() ? 1 : 0.5 }}>Add</button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {notNow > 0 && <div role="alert" style={warnStyle}>{notNow === 1 ? 'One of these is' : `${notNow} of these are`} not true on the page now. A run would fail here unless the page changes first.</div>}
      <div style={footerStyle}>
        <span style={{ fontSize: font.size.sm, color: chrome.muted, ...tabular }}>{rules.length === 0 ? 'Tick what should be true' : `${rules.length} to check`}</span>
        <span style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={onClose} style={secondaryButtonStyle}>Cancel</button>
          <button type="button" disabled={!rules.length} onClick={() => onAdd(rules)} style={{ ...primaryButtonStyle, opacity: rules.length ? 1 : 0.5 }}>{notNow > 0 ? 'Add anyway' : 'Add check'}</button>
        </span>
      </div>
    </div>
  );
}

const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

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
const groupTitleStyle = { fontSize: '10.5px', fontWeight: font.weight.semibold, color: chrome.muted, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '4px' };
const factRowStyle = { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 0', borderBottom: `1px solid ${chrome.border}`, fontSize: font.size.sm };
const techStyle = { display: 'block', fontSize: '10px', color: chrome.subtle, fontFamily: monoStack, marginTop: '1px' };
const checkboxStyle = { width: '14px', height: '14px', minWidth: 0, margin: '2px 0 0', padding: 0, flex: '0 0 auto', accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'checkbox', cursor: 'pointer' };
const selectStyle = { width: 'auto', height: '24px', background: chrome.deep, color: T.neutral[200], border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.sm, fontSize: '11px', padding: '0 4px' };
const smallInputStyle = { height: '24px', boxSizing: 'border-box', background: chrome.deep, border: `1px solid ${chrome.borderStrong}`, color: T.neutral[200], padding: '0 6px', borderRadius: radius.sm, fontSize: '11px', outline: 'none', fontFamily: fontStack };
const warnStyle = { padding: '8px 12px', borderTop: `1px solid ${chrome.border}`, color: T.status.warning.dark.fg, fontSize: font.size.xs, lineHeight: 1.4, flexShrink: 0 };
const footerStyle = { padding: '10px 12px', borderTop: `1px solid ${chrome.border}`, background: chrome.raised, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexShrink: 0 };
const primaryButtonStyle = { ...chromeBtn({ solid: true }), height: '30px', padding: '0 12px', fontWeight: font.weight.semibold, boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}` };
const secondaryButtonStyle = { ...chromeBtn(), height: '30px', padding: '0 12px', color: chrome.text, border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03) };
