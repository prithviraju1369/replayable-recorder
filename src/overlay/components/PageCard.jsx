import React, { useEffect, useState } from 'react';
import { chrome, chromeIconBtn } from '../../design/ui.js';
import { findVisibleText } from '../../replay/stepExecutor.js';
import Icon from './Icons.jsx';
import CardMove from './CardMove.jsx';
import { useCardPlace, cardStyle, cardHead, cardBody, cardFoot, cardWarn, subjectStyle, rowStyle, hintStyle, linkStyle, checkboxStyle, inputStyle, selectStyle, primaryButton, secondaryButton, nowStyle } from './cardKit.js';

// "The whole page": what is true of the page, not of one thing on it. Five lines; each
// ticked one becomes a step. Every line that can be judged on the page says whether it is
// true NOW, like the lines of the card for one thing, and the card warns before a check
// that is not true now is added (usability review, 2026-12-06: a text the page does not
// say was added without a word, and failed on the first run). The finer points (an error
// that is known, how strict a picture is compared, which accessibility standard) are in
// "options", which comes back to this card with its ticks kept.
// props: page { path, href, title, health { ready, errors, images, late }, keep?, added? },
// onAdd(spec), onOptions(kind, state), onClose.
export function pageLineNow({ what = 'address', value = '', href = '', title = '' } = {}) {
  const v = String(value || '').trim();
  if (!v) return null;
  return what === 'title' ? String(title || '').trim() === v : String(href || '').includes(v);
}
export default function PageCard({ page, controls = [], onAdd, onOptions = () => {}, onClose }) {
  const keep = page.keep || {};
  const added = page.added || {};
  const [addressOn, setAddressOn] = useState(!!keep.addressOn);
  const [what, setWhat] = useState(keep.what || 'address');
  const [address, setAddress] = useState(keep.address != null ? keep.address : (page.path || ''));
  const [title, setTitle] = useState(keep.title != null ? keep.title : (page.title || ''));
  const [saysOn, setSaysOn] = useState(!!keep.saysOn);
  const [negate, setNegate] = useState(!!keep.negate);
  const [text, setText] = useState(keep.text || '');
  const [healthy, setHealthy] = useState(!!keep.healthy && !added.healthy);
  const [looks, setLooks] = useState(!!keep.looks && !added.looks);
  const [accessible, setAccessible] = useState(!!keep.accessible && !added.accessible);
  const [cardRef, place, drag] = useCardPlace(null, 360, [], controls);
  const state = { addressOn, what, address, title, saysOn, negate, text, healthy, looks, accessible };
  // "options": the full panel of that check (an error that is known, a part of the page left
  // out of the picture, another accessibility standard). Rarely needed, one click away; what
  // is ticked here is handed along and is here again when that panel is done.
  const options = (kind) => <button type="button" onClick={() => onOptions(kind, state)} title="More for this line. What you ticked here is kept." style={{ ...linkStyle, flexShrink: 0 }}>options</button>;
  const h = page.health || {};
  const wrong = (h.errors || 0) + (h.images || 0);
  const value = what === 'title' ? title : address;

  // Does the page say the words now? Read from the page as a run reads it, a moment after
  // the last key, and again every second and a half (a page changes under the card).
  const [shown, setShown] = useState(null);
  useEffect(() => {
    const words = text.trim();
    if (!words) { setShown(null); return undefined; }
    const read = () => { try { setShown(!!findVisibleText(words)); } catch { setShown(null); } };
    const soon = setTimeout(read, 250);
    const again = setInterval(read, 1500);
    return () => { clearTimeout(soon); clearInterval(again); };
  }, [text]);
  const addressNow = pageLineNow({ what, value, href: page.href || (typeof location !== 'undefined' ? location.href : ''), title: typeof document !== 'undefined' ? document.title : page.title });
  const saysNow = shown == null ? null : (negate ? !shown : shown);

  const count = (addressOn && value.trim() ? 1 : 0) + (saysOn && text.trim() ? 1 : 0) + (healthy ? 1 : 0) + (looks ? 1 : 0) + (accessible ? 1 : 0);
  const waiting = (addressOn && !value.trim()) || (saysOn && !text.trim());
  const notNow = (addressOn && addressNow === false ? 1 : 0) + (saysOn && saysNow === false ? 1 : 0) + (healthy && h.ready && wrong > 0 ? 1 : 0);
  const add = () => onAdd({ address: addressOn ? { what, value } : null, says: saysOn ? { text, negate } : null, healthy, looks, accessible, notNow: { address: addressOn && addressNow === false, says: saysOn && saysNow === false, healthy: healthy && !!h.ready && wrong > 0 } });
  const now = (ok, on, why = '') => (ok == null ? null : <span style={nowStyle(ok, on)} title={ok ? 'True on the page now' : why || 'Not true on the page now'}>{on ? (ok ? '✓ true now' : '✗ not now') : (ok ? 'true now' : 'not true now')}</span>);
  const done = <span style={nowStyle(true, true)}>✓ added</span>;
  const line = (on, set, children, right, under = null) => (
    <div style={{ ...rowStyle, flexWrap: 'wrap' }}>
      <input type="checkbox" checked={on} onChange={() => set(!on)} style={checkboxStyle} aria-label="Check this" />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px', color: chrome.text }}>{children}</span>
      {right}
      {under}
    </div>
  );
  // The words go on a line of their own: beside the choice they had room for a few letters.
  const wide = { ...inputStyle, flex: '1 0 100%', width: '100%', boxSizing: 'border-box', marginTop: '2px' };
  return (
    <div ref={cardRef} data-qa-extension="true" style={{ ...cardStyle, ...place }} role="dialog" aria-label="Check the whole page">
      <CardMove drag={drag} />
      <div {...drag} style={{ ...cardHead, ...drag.style }}>
        <div style={{ minWidth: 0 }}>
          <div style={hintStyle}>What should be true of</div>
          <div style={subjectStyle}>this page</div>
        </div>
        <button type="button" onClick={onClose} title="Close without adding" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
      </div>
      <div style={cardBody}>
        <div data-testid="card-how" style={{ ...hintStyle, color: chrome.muted, marginBottom: '4px' }}>Tick what must be true of this page every time this test runs. Then press “Add check”.</div>
        {line(addressOn, setAddressOn, <>
          <span>Its</span>
          <select value={what} onChange={e => { setWhat(e.target.value); setAddressOn(true); }} aria-label="The address or the title of the page" style={selectStyle}><option value="address">address contains</option><option value="title">title is</option></select>
          <input value={value} onChange={e => { (what === 'title' ? setTitle : setAddress)(e.target.value); setAddressOn(true); }} aria-label={what === 'title' ? 'The title you expect' : 'The part of the address you expect'} style={wide} />
        </>, <span data-testid="now-address">{now(addressNow, addressOn, what === 'title' ? 'The title of the page is something else now' : 'The address of the page does not contain this now')}</span>)}
        {line(saysOn, setSaysOn, <>
          <span>The page</span>
          <select value={negate ? 'not' : 'says'} onChange={e => { setNegate(e.target.value === 'not'); setSaysOn(true); }} aria-label="Says it, or does not say it" style={selectStyle}><option value="says">says</option><option value="not">does not say</option></select>
          <input value={text} onChange={e => { setText(e.target.value); setSaysOn(true); }} placeholder={negate ? 'Words it must not show' : 'Words the page shows'} aria-label="The text" style={wide} />
        </>, <span data-testid="now-says">{text.trim() ? now(saysNow, saysOn, negate ? 'The page says this now' : 'The page does not say this now') : null}</span>)}
        {line(healthy, setHealthy, <span>It has no errors and no broken images</span>, <>{added.healthy ? done : h.ready ? <span style={nowStyle(wrong === 0, healthy)} title={h.late ? 'Errors logged before the recording started were not heard' : ''}>{wrong === 0 ? (healthy ? '✓ true now' : 'true now') : (healthy ? `✗ ${wrong} now` : `${wrong} now`)}</span> : null}{options('page-health')}</>)}
        {line(looks, setLooks, <span>It looks the same as last time</span>, <>{added.looks ? done : null}{options('looks-same')}</>,
          <span data-testid="looks-first" style={{ ...hintStyle, flex: '1 0 100%', paddingLeft: '22px' }}>The first run only keeps a screenshot. Runs after it compare with that one.</span>)}
        {line(accessible, setAccessible, <span>It has no serious accessibility problems</span>, <>{added.accessible ? done : null}{options('accessible')}</>)}
        <div style={{ ...hintStyle, marginTop: '9px' }}>Each line you tick becomes one step. “options” opens more for that line (a known error, a part left out of the screenshot, one part of the page only) and comes back here.</div>
      </div>
      {notNow > 0 && <div role="alert" style={cardWarn}>Not true on the page now. A run would fail here unless the page changes first.</div>}
      <div style={cardFoot}>
        <span style={{ ...hintStyle, marginRight: 'auto' }}>{waiting ? 'Type the words first' : count ? `${count} to check` : 'Tick at least one line'}</span>
        <button type="button" onClick={onClose} style={secondaryButton}>Cancel</button>
        <button type="button" disabled={!count || waiting} onClick={add} style={{ ...primaryButton, opacity: count && !waiting ? 1 : 0.5 }}>{notNow > 0 ? 'Add anyway' : 'Add check'}</button>
      </div>
    </div>
  );
}
