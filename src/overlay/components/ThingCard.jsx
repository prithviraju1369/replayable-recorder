import React, { useState, useMemo } from 'react';
import { chrome, font, chromeIconBtn } from '../../design/ui.js';
import { evaluateElementRule } from '../../replay/elementFacts.js';
import { fillRemembered } from '../../recorder/remember.js';
import Icon from './Icons.jsx';
import CardMove from './CardMove.jsx';
import PartList from './PartList.jsx';
import { useCardPlace, cardStyle, cardHead, cardBody, cardFoot, cardWarn, subjectStyle, rowStyle, hintStyle, linkStyle, noteStyle, checkboxStyle, inputStyle, primaryButton, secondaryButton, nowStyle } from './cardKit.js';

// "Something on the page", one thing: the card beside what was clicked. Its name in the
// page's own words, at most four checks that fit it (what it says, that it can be clicked,
// that it is shown), each saying whether it is true now, and "Remember it for later".
// Nothing about how it looks or what the site's code calls it: that is the Figma check's
// job, and a developer's. A click on a second value turns this into the values card.
//
// props: anchor ({left,top,right,bottom}), subject, options [{ id, text, note?, rule }],
// top (ids offered), facts, cannot (a line for a picture or stars with nothing to read),
// numberInside (a number shown on a button: "Check just the number"), remembered,
// rememberLabel (a name in a person's words), rememberValue, levels/shown/selected
// (the parts list), handlers onSelect, onHover, onShowAll, onAdd(rules), onRemember(name), onClose.
export default function ThingCard({ anchor, avoid = [], item = null, controls = [], subject = '', options, top = [], facts, cannot = '', numberInside = '', remembered = {}, rememberLabel = '', rememberValue = '', levels, shown, selected, partsOpen = false, onSelect, onHover, onShowAll, onAdd, onRemember, onNumber = () => {}, onClose }) {
  const [ticked, setTicked] = useState({});
  const [showParts, setShowParts] = useState(selected !== 0 || !!partsOpen);
  const [naming, setNaming] = useState(false);
  // The name in the person's own words ("cart count"); the recorder keeps it as typed.
  const [name, setName] = useState(rememberLabel);
  const rows = top.map(id => options.find(o => o.id === id)).filter(Boolean);
  const rules = useMemo(() => rows.filter(o => ticked[o.id]).map(o => o.rule), [rows, ticked]);
  const liveOf = (rule) => evaluateElementRule(typeof rule.value === 'string' && rule.value.includes('{{') ? { ...rule, value: fillRemembered(rule.value, remembered) } : rule, facts);
  const notNow = rules.filter(r => { const l = liveOf(r); return l && !l.passed; }).length;
  const [cardRef, place, drag] = useCardPlace(anchor, 170 + rows.length * 36, avoid, controls, item);

  return (
    <div ref={cardRef} data-qa-extension="true" style={{ ...cardStyle, ...place }} role="dialog" aria-label="Check this: what should be true of it">
      <CardMove drag={drag} />
      <div {...drag} style={{ ...cardHead, ...drag.style }}>
        <div style={{ minWidth: 0 }}>
          <div style={hintStyle}>{selected === 0 ? 'You clicked' : 'You chose'}</div>
          <div data-testid="clicked-subject" style={subjectStyle}>{subject || 'this part of the page'}</div>
        </div>
        <button type="button" onClick={onClose} title="Close without adding" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
      </div>
      <div style={cardBody}>
        {rows.length > 0 && <div data-testid="card-how" style={{ ...hintStyle, color: chrome.muted, marginBottom: '4px' }}>Tick what must be true every time this test runs. Then press “Add check”.</div>}
        {rows.length === 0 && <div style={hintStyle}>Nothing to check on this part. Click the words or the button you mean.</div>}
        {cannot && <div data-testid="card-cannot" style={noteStyle}>{cannot}</div>}
        {rows.map(o => {
          const on = !!ticked[o.id];
          const live = liveOf(o.rule);
          return (
            <label key={o.id} style={{ ...rowStyle, cursor: 'pointer' }}>
              <input type="checkbox" checked={on} onChange={() => setTicked(t => ({ ...t, [o.id]: !t[o.id] }))} style={checkboxStyle} />
              <span style={{ flex: 1, minWidth: 0, color: chrome.text, wordBreak: 'break-word' }}>{o.text}{o.note && <span style={{ color: chrome.subtle, fontSize: font.size.xs }}>{'  '}({o.note})</span>}</span>
              {live && <span style={nowStyle(live.passed, on)} title={live.passed ? 'True on the page now' : `Not true now: ${live.actual}`}>{on ? (live.passed ? '✓ true now' : '✗ not now') : (live.passed ? 'true now' : 'not true now')}</span>}
            </label>
          );
        })}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginTop: '9px' }}>
          {numberInside !== '' && <button type="button" data-testid="just-the-number" onClick={onNumber} style={linkStyle}>Check just the number “{numberInside}”</button>}
          {rememberValue !== '' && <button type="button" onClick={() => setNaming(v => !v)} aria-expanded={naming} style={linkStyle}>Remember it for later</button>}
          <button type="button" onClick={() => setShowParts(v => !v)} aria-expanded={showParts} style={linkStyle}>{showParts ? 'Hide the other parts' : 'Not this part?'}</button>
        </div>
        {naming && (
          <div style={{ marginTop: '7px' }}>
            <div style={hintStyle}>Give it a name so a later step can compare with it, for example after adding another product. It is “{String(rememberValue).slice(0, 30)}” now.</div>
            <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
              <input value={name} onChange={e => setName(e.target.value.slice(0, 40))} onKeyDown={e => { if (e.key === 'Enter' && name.trim()) onRemember(name.trim()); }} placeholder="for example: cart count" aria-label="Name of the remembered value" style={{ ...inputStyle, flex: 1 }} />
              <button type="button" disabled={!name.trim()} onClick={() => onRemember(name.trim())} style={{ ...secondaryButton, height: '26px', opacity: name.trim() ? 1 : 0.5 }}>Remember</button>
            </div>
          </div>
        )}
        {showParts && (
          <div style={{ marginTop: '8px' }}>
            <div style={{ ...hintStyle, marginBottom: '4px' }}>What you clicked and what it sits inside. Point at a line to see it on the page.</div>
            <PartList levels={levels} shown={shown} selected={selected} onSelect={onSelect} onHover={onHover} onShowAll={onShowAll} />
          </div>
        )}
        <div style={{ ...hintStyle, marginTop: '9px' }}>To check several values together (prices, a total and its lines), click another one on the page.</div>
      </div>
      {notNow > 0 && <div role="alert" style={cardWarn}>Not true on the page now. A run would fail here unless the page changes first.</div>}
      <div style={cardFoot}>
        {/* Why "Add check" is grey: said beside it. */}
        {rows.length > 0 && !rules.length && <span data-testid="card-why-grey" style={{ ...hintStyle, marginRight: 'auto' }}>Tick at least one line</span>}
        <button type="button" onClick={onClose} style={secondaryButton}>Cancel</button>
        <button type="button" disabled={!rules.length} onClick={() => onAdd(rules, { notNow: notNow > 0 })} style={{ ...primaryButton, opacity: rules.length ? 1 : 0.5 }}>{notNow > 0 ? 'Add anyway' : 'Add check'}</button>
      </div>
    </div>
  );
}
