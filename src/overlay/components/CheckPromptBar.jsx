import { useState, useRef } from 'react';
import { T, chrome, chromeBtn, darkSurface, darkBadge, input, focusRing, radius, font } from '../../design/ui.js';
import { execPattern, collapse } from '../../replay/valueCompare.js';
import { patternFromMarks, exampleWithMarks, markKindOf } from '../../services/stepWords.js';
import Icon from './Icons.jsx';

// One instruction at a time, under the toolbar, while a check is being added.
// Replaces the old mode-switch bar: the user chose what to check from the menu,
// so the bar only has to say what to do next.
const PROMPTS = {
  'thing': { text: 'Click what you want to check. For several values together (prices, a total and its lines), click each of them.', done: 'Cancel' },
  'element-visible': { text: 'Click what should be visible on the page.', done: 'Done' },
  'element-not-visible': { text: 'Click what should be hidden.', done: 'Done' },
  'element-has': { text: 'Click what you want to check. Next, choose which part and what should be true about it.', done: 'Done' },
  'accessible': { text: 'Check the whole page, or click a part of it (a dialog, a form) to check only that part.', action: 'Check the whole page', done: 'Cancel' },
  'text-visible': { text: 'Click the text that should be on the page, or type it:', input: 'text', done: 'Done' },
  'text-not-visible': { text: 'Click the text that should not be on the page, or type it:', input: 'text', done: 'Done' },
  'url-contains': { text: 'What should be true about this page?', input: 'page', done: 'Cancel' },
  'looks-same': { text: 'Keep a screenshot of the whole page, or click the part of it that should keep its look.', action: 'The whole page', done: 'Cancel' },
  'list': { text: 'Click a value: one item of a list, one cell of a column, or any value on the page. Then click more to add them.', done: 'Done' },
  'remember': { text: 'Click the value to remember (an order number, a total, what a field holds). Next, name it.', done: 'Done' },
  'spacing': { text: 'Click the first part, then the second: the space between them is saved as a check. For the space inside a box, click something and then the box it sits in.', done: 'Done' },
  'figma-pick': { text: 'Click the part of the page that this Figma design shows.', done: 'Cancel' },
};

// What the page check starts from: the part of the address after the site, the whole
// address for "is exactly", the title as it is now.
function pageDefault(what, op) {
  try {
    if (what === 'title') return document.title || '';
    return op === 'equals' ? window.location.href : window.location.pathname;
  } catch { return ''; }
}
// (the text as it reads now is typed or pasted; a click on the page records "this text" at once)
const selectStyle = { height: '30px', background: chrome.raised, color: chrome.text, border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.sm, fontSize: font.size.sm, padding: '0 4px', flexShrink: 0 };

export default function CheckPromptBar({ activeCheck, addedCount, onDone, onSubmitText, onSubmitUrl, onSubmitPage, onAction }) {
  const prompt = PROMPTS[activeCheck?.kind];
  const [what, setWhat] = useState('address');
  const [op, setOp] = useState('contains');
  const [value, setValue] = useState(() => (activeCheck?.kind === 'url-contains' ? pageDefault('address', 'contains') : ''));
  // The text follows the two choices until the person has typed their own.
  const [typed, setTyped] = useState(false);
  // "Text is on the page": the text itself, or a pattern some text on the page matches.
  const [asPattern, setAsPattern] = useState(false);
  // …or the text as it reads now, with the parts of it that change MARKED (selected in the
  // field, then named): the pattern is made from that, and nobody has to write one.
  const [changing, setChanging] = useState(false);
  const [marks, setMarks] = useState([]);
  const field = useRef(null);
  if (!prompt) return null;
  const canBePattern = activeCheck.kind === 'text-visible';
  const marked = canBePattern && changing && marks.length > 0 ? patternFromMarks(value, marks, { whole: false }) : null;
  const mark = (kind) => {
    const el = field.current;
    if (!el || el.selectionEnd <= el.selectionStart) return;
    const start = el.selectionStart, end = el.selectionEnd;
    setMarks(prev => [...prev.filter(m => m.end <= start || m.start >= end), { start, end, kind: kind || markKindOf(value.slice(start, end)) }]);
  };
  const patternNow = (() => {
    if (marked) {
      let text = '';
      try { text = document.body ? (document.body.innerText ?? document.body.textContent ?? '') : ''; } catch { text = ''; }
      const r = execPattern(marked, collapse(text.slice(0, 20000)));   // a look at the page as it is, on its own thread: bounded
      return !r.ok ? { ok: false, words: `That cannot be looked for: the pattern ${r.reason}` } : r.match ? { ok: true, words: `Reads like “${exampleWithMarks(value, marks)}”. On the page now: “${r.match[0].length > 50 ? `${r.match[0].slice(0, 49)}…` : r.match[0]}”` } : { ok: false, words: `Reads like “${exampleWithMarks(value, marks)}”, but nothing on the page does now` };
    }
    if (canBePattern && changing) return value.trim() ? { ok: true, words: 'Now select the part of it that changes (drag over it in the field), and say what it is.' } : null;
    if (!(canBePattern && asPattern) || !value.trim()) return null;
    let text = '';
    try { text = document.body ? (document.body.innerText ?? document.body.textContent ?? '') : ''; } catch { text = ''; }
    const r = execPattern(value.trim(), collapse(text.slice(0, 100000)));
    return !r.ok ? { ok: false, words: `The pattern ${r.reason}` } : r.match ? { ok: true, words: `On the page now: “${r.match[0].length > 60 ? `${r.match[0].slice(0, 59)}…` : r.match[0]}”` } : { ok: false, words: 'Nothing on the page matches now' };
  })();
  const choose = (nextWhat, nextOp) => { setWhat(nextWhat); setOp(nextOp); if (!typed) setValue(nextOp === 'matches' ? '' : pageDefault(nextWhat, nextOp)); };

  const submit = () => {
    const v = value.trim();
    if (!v) return;
    if (prompt.input === 'page') { (onSubmitPage || ((s) => onSubmitUrl(s.value)))({ what, op, value: v }); return; }
    if (prompt.input === 'url') onSubmitUrl(v);
    else if (canBePattern && changing) { if (!marked) return; if (onSubmitPage) onSubmitPage({ what: 'text', op: 'matches', value: marked, like: exampleWithMarks(value, marks) }); setMarks([]); }
    else if (canBePattern && asPattern) { if (onSubmitPage) onSubmitPage({ what: 'text', op: 'matches', value: v }); }
    else onSubmitText(v, activeCheck.kind === 'text-not-visible');
    setValue('');
  };

  return (
    <div data-qa-extension="true" role="status" style={{
      ...darkSurface({ r: radius.lg }),
      marginTop: '8px', width: 'max-content', maxWidth: prompt.input === 'page' ? '560px' : '460px', minWidth: prompt.input === 'page' ? '480px' : '300px',
      padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', userSelect: 'none',
      animation: 'qa-pop-in 160ms cubic-bezier(0.2, 0, 0, 1)',
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
        <span aria-hidden="true" style={{ width: '20px', height: '20px', borderRadius: radius.sm, background: chrome.accentSoft, color: chrome.accentText, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: '1px' }}>
          <Icon name="target" size={12} />
        </span>
        <span style={{ color: chrome.text, fontSize: font.size.md, fontWeight: font.weight.medium, lineHeight: 1.45, flex: 1, paddingTop: '2px' }}>{prompt.text}</span>
        {addedCount > 0 && <span style={{ ...darkBadge('success'), marginTop: '3px' }}><Icon name="check" size={10} /> {addedCount} added</span>}
        {prompt.action && onAction && <button onClick={() => onAction(activeCheck.kind)} style={{ ...chromeBtn({ solid: true }), height: '26px', padding: '0 10px', whiteSpace: 'nowrap' }}>{prompt.action}</button>}
        <button onClick={onDone} style={{ ...chromeBtn(), height: '26px', border: `1px solid ${chrome.borderStrong}`, color: chrome.text, background: chrome.raised }}>{prompt.done}</button>
      </div>
      {prompt.input && (
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', paddingLeft: '30px' }}>
          {prompt.input === 'page' && (
            <>
              <select value={what} onChange={e => choose(e.target.value, op)} aria-label="The address or the title of the page" style={selectStyle}>
                <option value="address">Address</option>
                <option value="title">Title</option>
              </select>
              <select value={op} onChange={e => choose(what, e.target.value)} aria-label="How it should compare" style={selectStyle}>
                <option value="contains">contains</option>
                <option value="equals">is exactly</option>
                <option value="notContains">does not contain</option>
                <option value="matches">matches the pattern</option>
              </select>
            </>
          )}
          {canBePattern && (
            <select value={changing ? 'changing' : asPattern ? 'pattern' : 'text'} onChange={e => { setChanging(e.target.value === 'changing'); setAsPattern(e.target.value === 'pattern'); setMarks([]); }} aria-label="The text itself, a text with a part that changes, or a pattern" style={selectStyle}>
              <option value="text">this text</option>
              <option value="changing">a text, part of it changes</option>
              <option value="pattern">a pattern</option>
            </select>
          )}
          <input
            autoFocus
            ref={field}
            value={value}
            onChange={e => { setTyped(true); setValue(e.target.value); setMarks([]); }}
            onKeyDown={e => { if (e.key === 'Enter') submit(); }}
            onFocus={e => { e.currentTarget.style.borderColor = chrome.accent; e.currentTarget.style.boxShadow = focusRing(true); }}
            onBlur={e => { e.currentTarget.style.borderColor = chrome.borderStrong; e.currentTarget.style.boxShadow = 'none'; }}
            placeholder={prompt.input === 'page' ? (op === 'matches' ? '^/orders/\\d+$' : what === 'title' ? 'Order confirmed' : '/checkout/success') : prompt.input === 'url' ? '/checkout/success' : canBePattern && asPattern ? 'Order A-\\d{4} confirmed' : 'Type the exact text…'}
            style={{ ...input({ dark: true, mono: prompt.input === 'url' || (prompt.input === 'page' && what === 'address') || (canBePattern && asPattern) }), flex: 1, minWidth: 0 }}
          />
          <button onClick={submit} style={{ ...chromeBtn({ solid: true }), height: '30px', fontWeight: font.weight.semibold }}>Add check</button>
        </div>
      )}
      {canBePattern && changing && value.trim() && (
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', paddingLeft: '30px', flexWrap: 'wrap' }}>
          <span style={{ color: chrome.muted, fontSize: font.size.sm }}>The selected part is</span>
          {[['number', 'a number'], ['letters', 'letters'], ['any', 'anything']].map(([kind, words]) => (
            <button key={kind} type="button" onMouseDown={e => e.preventDefault()} onClick={() => mark(kind)} style={{ ...chromeBtn(), height: '26px', border: `1px solid ${chrome.borderStrong}`, color: chrome.text, background: chrome.raised }}>{words}</button>
          ))}
          {marks.length > 0 && <button type="button" onClick={() => setMarks([])} style={{ ...chromeBtn(), height: '26px', color: chrome.muted }}>Start over</button>}
        </div>
      )}
      {patternNow && (
        <div style={{ paddingLeft: '30px', fontSize: font.size.sm, color: patternNow.ok ? T.status.success.dark.fg : T.status.danger.dark.fg }}>{patternNow.ok ? '✓ ' : '✗ '}{patternNow.words}</div>
      )}
    </div>
  );
}
