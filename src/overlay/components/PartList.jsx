import React from 'react';
import { chrome, font, radius, transition } from '../../design/ui.js';

// "Which part?": the element a person clicked and what it sits inside, outermost first,
// named in words (recorder/elementTree.js). Hovering a line outlines it on the page; arrow
// keys move the choice. Shared by the "Element has…" and accessibility panels.
// props: levels [{ title, clicked }], shown { indexes, hidden }, selected, onSelect, onHover, onShowAll.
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
  return (
    <>
      <div role="listbox" aria-label="What you clicked and what it sits inside" tabIndex={0} onKeyDown={onKeyDown} style={{ display: 'flex', flexDirection: 'column', gap: '2px', outline: 'none' }} onMouseLeave={() => onHover(null)}>
        {listed.map((i, row) => {
          const l = levels[i];
          const on = i === selected;
          return (
            <div key={i} role="option" aria-selected={on} onClick={() => onSelect(i)} onMouseEnter={() => onHover(i)}
              style={{ ...levelStyle, paddingLeft: `${10 + Math.min(row, 6) * 10}px`, background: on ? chrome.accentSoft : 'transparent', borderColor: on ? chrome.accent : 'transparent' }}>
              <span aria-hidden="true" style={{ ...radioStyle, borderColor: on ? chrome.accent : chrome.borderStrong, background: on ? chrome.accent : 'transparent' }} />
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: chrome.text, fontWeight: on ? font.weight.semibold : font.weight.regular }}>{l.title}</span>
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
