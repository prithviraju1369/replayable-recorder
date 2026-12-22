import React, { useEffect, useRef } from 'react';
import { chrome, font, radius, transition } from '../../design/ui.js';

// "Which part?": the element a person clicked and what it sits inside, outermost first,
// named in words (recorder/elementTree.js). Hovering a line outlines it on the page; arrow
// keys move the choice. Shared by the "Element has…" and accessibility panels.
// props: levels [{ title, clicked, html? }], shown { indexes, hidden }, selected, onSelect, onHover, onShowAll.
export default function PartList({ levels, shown, selected, onSelect, onHover, onShowAll }) {
  const onKeyDown = (e) => {
    const at = shown.indexes.indexOf(selected);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = shown.indexes[Math.max(0, Math.min(shown.indexes.length - 1, at + (e.key === 'ArrowDown' ? -1 : 1)))];
      if (next != null) onSelect(next);
    }
  };
  const listed = [...shown.indexes].reverse();
  // The chosen part is in sight when the list opens in a short card, and as the arrow keys move
  // it. Only the card is scrolled, never the page behind it.
  const chosen = useRef(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const row = chosen.current;
      let box = row && row.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      if (!box || box === document.body || box === document.documentElement || box === document.scrollingElement) return;
      const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.bottom > b.bottom - 8) box.scrollTop += r.bottom - b.bottom + 8; else if (r.top < b.top + 8) box.scrollTop -= b.top + 8 - r.top;
    });
    return () => cancelAnimationFrame(id);
  }, [selected]);
  return (
    <>
      <div role="listbox" aria-label="What you clicked and what it sits inside" tabIndex={0} onKeyDown={onKeyDown} style={{ display: 'flex', flexDirection: 'column', gap: '2px', outline: 'none' }} onMouseLeave={() => onHover(null)}>
        {listed.map((i, row) => {
          const l = levels[i];
          const on = i === selected;
          return (
            <div key={i} ref={on ? chosen : null} role="option" aria-selected={on} onClick={() => onSelect(i)} onMouseEnter={() => onHover(i)}
              style={{ ...levelStyle, paddingLeft: `${10 + Math.min(row, 6) * 10}px`, background: on ? chrome.accentSoft : 'transparent', borderColor: on ? chrome.accent : 'transparent' }}>
              <span aria-hidden="true" style={{ ...radioStyle, borderColor: on ? chrome.accent : chrome.borderStrong, background: on ? chrome.accent : 'transparent' }} />
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: chrome.text, fontWeight: on ? font.weight.semibold : font.weight.regular }}>{l.title}</span>
              {l.html && <span title={l.html} style={{ fontSize: '10.5px', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', color: chrome.subtle, flexShrink: 0 }}>{l.html.replace(/^<([^\s>]+)[\s\S]*$/, '<$1>')}</span>}
              {l.clicked && <span style={{ fontSize: '10.5px', color: chrome.subtle, flexShrink: 0 }}>you clicked here</span>}
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
        <span style={{ fontSize: '10.5px', color: chrome.subtle }}>The innermost is what you clicked</span>
        {shown.hidden > 0 && <button type="button" onClick={onShowAll} style={linkButtonStyle}>Show every part ({shown.hidden} more)</button>}
      </div>
    </>
  );
}

const levelStyle = {
  display: 'flex', alignItems: 'center', gap: '8px', minHeight: '30px', paddingRight: '10px',
  borderRadius: radius.md, border: '1px solid transparent', cursor: 'pointer', fontSize: font.size.sm,
  transition: transition('background-color, border-color'),
};
const radioStyle = { width: '10px', height: '10px', borderRadius: '50%', border: '1.5px solid', flexShrink: 0, boxSizing: 'border-box' };
export const linkButtonStyle = { background: 'none', border: 'none', padding: 0, color: chrome.accentText, fontSize: '11px', cursor: 'pointer' };
