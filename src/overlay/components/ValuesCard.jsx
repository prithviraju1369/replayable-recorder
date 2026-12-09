import React, { useState, useMemo } from 'react';
import { T, chrome, font, chromeIconBtn, tabular } from '../../design/ui.js';
import { evaluateListRule, orderWords } from '../../replay/listCheck.js';
import { parseNumber, showNumber, execPattern } from '../../replay/valueCompare.js';
import { parseCompareSpec, judgeCompare, compareWords, detectCompareKind } from '../../replay/compareCheck.js';
import { patternFromMarks, exampleWithMarks } from '../../services/stepWords.js';
import Icon from './Icons.jsx';
import CardMove from './CardMove.jsx';
import { MORE_PAGES_LINE } from '../../recorder/pageSigns.js';
import { useCardPlace, tickedRules, cardStyle, cardHead, cardBody, cardFoot, cardWarn, subjectStyle, rowStyle, hintStyle, linkStyle, noteStyle, checkboxStyle, inputStyle, primaryButton, secondaryButton, nowStyle } from './cardKit.js';

// "Something on the page", several values: the card after a second value was clicked.
// Which ones it took ("all like the ones you clicked" or "only the ones you clicked", with
// the values each would take), then at most four things that could be true of them, each
// saying whether it is true now: sorted, each reads like “$…”, how many, what they add up
// to, one is the sum of the others. One more line sets them against another value on the
// page (the next click chooses it). A selection can be saved with nothing ticked: every
// other rule (in sequence, none of them, exactly these…) is added on the test's page.
//
// props: anchor, candidates [{ title, each, doubt, count, sample }], selected, facts
// { texts, count, by, order }, picked [{ label }], pickedCount, other ({ label, text } |
// null), pickingOther, dateOrder, handlers onSelect, onHover, onLabel(i, text),
// onPickOther, onClearOther, onAdd({ rules, pages, compare }), onClose.
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`;
const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const short = (t, n = 18) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

const plural = (kind, n) => (n === 1 ? kind : ({ 'tick box': 'tick boxes', value: 'values' })[kind] || `${kind}s`);
// A name with a number in it and a line whose kind cannot be told are not "different kinds".
const LOOSE = new Set(['name', 'line', 'text']);
const article = (kind) => `${/^[aeiou]/i.test(kind) ? 'an' : 'a'} ${kind}`;
// What was clicked, in one word a person would use, and whether the clicks mix kinds.
// kinds: ['price', 'price', 'name'] → { word: 'value', mixed: 'prices and a name', odd: 'name' }.
export function kindsSaid(kinds = []) {
  const counts = new Map();
  for (const k of kinds) counts.set(k, (counts.get(k) || 0) + 1);
  if (counts.size <= 1) return { word: kinds[0] || 'value', mixed: '', odd: '' };
  // Prices, plain numbers and numbers with a label ("Total: $43.18") are all amounts: a
  // total clicked with its lines is not "different kinds of things".
  if ([...counts.keys()].every(k => k === 'price' || k === 'number' || k === 'amount')) return { word: 'amount', mixed: '', odd: '' };
  if (counts.has('line') && [...counts.keys()].every(k => LOOSE.has(k) || k === 'amount')) return { word: 'line', mixed: '', odd: '' };
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const said = sorted.map(([k, n]) => (n === 1 ? article(k) : plural(k, n)));
  const mixed = said.length === 2 ? said.join(' and ') : `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}`;
  const odd = sorted[sorted.length - 1][1] === 1 && sorted[0][1] > 1 && sorted.length === 2 ? sorted[1][0] : '';
  return { word: 'value', mixed, odd };
}

export default function ValuesCard({ anchor, avoid = [], item = null, controls = [], kinds = [], paged = false, joined = false, fromRow = null, candidates, selected, facts, picked = [], pickedCount = 2, other = null, pickingOther = false, dateOrder = 'mdy', onSelect, onHover, onLabel = () => {}, onPickOther = () => {}, onClearOther = () => {}, onBack = null, onAdd, onClose }) {
  const line = candidates[selected] || {};
  const each = !!line.each;
  const said = kindsSaid(kinds);
  const controlsOnly = kinds.length > 0 && kinds.every(k => k === 'button' || k === 'link' || k === 'tick box');
  const distinct = new Set(facts.texts).size;
  const nameOf = (i) => (picked[i] && picked[i].label) || `the ${ordinal(i + 1)}`;
  const numbers = facts.texts.map(t => parseNumber(t));
  const allNumbers = numbers.length > 0 && numbers.every(n => n != null);
  const sumNow = allNumbers ? numbers.reduce((a, b) => a + b, 0) : null;
  const sumOfOthers = allNumbers && numbers.length >= 3 ? numbers.findIndex(n => Math.abs(n - (sumNow - n)) < 0.005) : -1;
  // The shape the values share with their numbers left open (“$…”), when they all fit it.
  const shape = useMemo(() => {
    const first = facts.texts[0] || '';
    if (facts.texts.length < 2 || first.length > 60 || !/\d/.test(first)) return null;
    const marks = Array.from(first.matchAll(/\d[\d.,]*\d|\d/g)).map(m => ({ start: m.index, end: m.index + m[0].length, kind: 'number' }));
    const like = exampleWithMarks(first, marks);
    if (!marks.length || like.replace(/…/g, '').trim() === '') return null;
    const pattern = patternFromMarks(first, marks);
    const fits = facts.texts.every(t => { try { const r = execPattern(pattern, t.slice(0, 200)); return r.ok && !!r.match; } catch { return false; } });
    const decimals = marks.length === 1 ? ((first.slice(marks[0].start, marks[0].end).match(/\.(\d{1,2})$|,(\d{2})$/) || []).slice(1).find(Boolean) || '').length : 0;
    return fits ? { pattern, like, decimals } : null;
  }, [facts.texts.join('\u0001')]);

  // A word every value has: "all results contain the word" (the case of its letters does not matter).
  const common = useMemo(() => {
    const texts = facts.texts.map(t => String(t).toLowerCase());
    if (texts.length < 2 || texts.some(t => !t)) return '';
    const words = [...new Set(String(facts.texts[0]).match(/[\p{L}\p{N}]{2,}/gu) || [])].filter(w => /\p{L}/u.test(w) && texts.every(t => t.includes(w.toLowerCase())));
    return words.sort((a, b) => b.length - a.length)[0] || '';
  }, [facts.texts.join('\u0001')]);
  const [word, setWord] = useState(null);
  const contains = (word == null ? common : word).trim();
  // Not for one column's values ("Due, Smith"): those are a list that does add up.
  const total3 = allNumbers && !picked.every(p => /, /.test(p.label || '')) && numbers.some((n, i) => numbers.some((a, j) => j !== i && numbers.some((c, k) => k > j && k !== i && Math.abs(a + c - n) < 0.005)));
  const rulesBy = {
    contains: { rule: { kind: 'every', op: 'contains', value: contains }, label: 'Every one contains the word' },
    sorted: { rule: { kind: 'sorted', by: facts.by, direction: facts.order === 'desc' ? 'desc' : 'asc', ...(facts.by === 'date' ? { dateOrder } : {}) }, label: `They are sorted ${orderWords(facts.by, facts.order === 'desc' ? 'desc' : 'asc')}` },
    shape: shape ? { rule: { kind: 'every', op: 'matches', value: shape.pattern, like: shape.like }, label: `Each one reads like “${facts.by === 'date' ? `${facts.texts[0]}” (any date written that way)` : `${shape.like}”`}${shape.decimals ? ` (“…” can be any amount with ${shape.decimals} ${shape.decimals === 1 ? 'digit' : 'digits'} after the point)` : ''}` } : null,
    count: { rule: { kind: 'count', op: 'equals', value: facts.count }, label: `There are ${facts.count} of them${paged ? ' on this page' : ''}` },
    sum: sumNow != null && facts.by === 'number' ? { rule: { kind: 'sum', op: 'equals', value: showNumber(sumNow) }, label: `They add up to ${showNumber(sumNow)}` } : null,
    total: sumOfOthers >= 0 ? { rule: { kind: 'total', which: each ? sumOfOthers + 1 : (sumOfOthers === 0 ? 'first' : 'last') }, label: each ? `${capitalize(nameOf(sumOfOthers))} is the sum of the others` : 'One is the sum of the others' } : null,
    unique: { rule: { kind: 'unique' }, label: 'No two are the same' },
    same: { rule: { kind: 'same' }, label: 'They say the same' },
  };
  const items = facts.texts.map(text => ({ text, where: [] }));
  const eachSpec = each ? { each: picked.map(p => ({ label: p.label || '', locators: ['x'] })) } : {};
  const liveOf = (rule) => { try { return evaluateListRule(rule, items, { rules: [rule], ...eachSpec }); } catch { return null; } };
  const holds = (id) => { const r = rulesBy[id]; const l = r ? liveOf(r.rule) : null; return !!(l && l.passed); };
  // Only what could be true is offered; values clicked one by one are about each other.
  const textual = facts.by === 'text' && facts.count >= 2 && !facts.texts.some(t => !t);
  // A rule that makes no sense for what was clicked is not offered (six buttons that all
  // say "Add to cart" are not "sorted A to Z"): an order needs values that differ, and
  // things a person presses are not put in order at all. A rule that fits and is not true
  // NOW is offered all the same, and says "not true now": "sorted low to high" used to be
  // there only for a list that was sorted already, so nobody with an unsorted list learned
  // that it exists (usability review, 2026-12-06).
  const orderFits = facts.count > 1 && distinct > 1 && !controlsOnly;
  const offered = (each
    ? [facts.count >= 3 && rulesBy.total ? 'total' : null, facts.count === 2 && holds('same') ? 'same' : null, facts.count >= 3 && orderFits && holds('sorted') ? 'sorted' : null, facts.count >= 3 && !rulesBy.total && rulesBy.sum && !total3 ? 'sum' : null, rulesBy.shape ? 'shape' : null, textual && !controlsOnly ? 'contains' : null, facts.count >= 2 && orderFits && !holds('same') && holds('unique') ? 'unique' : null]
    : [orderFits && (facts.by !== 'text' || holds('sorted')) ? 'sorted' : null, rulesBy.shape ? 'shape' : null, textual && !controlsOnly ? 'contains' : null, 'count', facts.count > 1 && rulesBy.sum ? 'sum' : null, orderFits && holds('unique') ? 'unique' : null, controlsOnly && facts.count > 1 && holds('same') ? 'same' : null]
  ).filter(Boolean).slice(0, 4);
  const [ticked, setTicked] = useState({});
  const rules = tickedRules(offered, ticked, id => rulesBy[id].rule, id => id !== 'contains' || !!contains);

  // Against a value outside the selection: whichever of "how many there are" and "their
  // sum" it equals now is what is compared (it says "4 results" over 4 cards; a total under a column).
  const single = each && facts.count === 1;
  const otherNumber = other ? parseNumber(other.text) : null;
  const part = single ? 'this' : otherNumber != null && otherNumber === facts.count ? 'count' : sumNow != null && otherNumber != null && Math.abs(otherNumber - sumNow) < 0.005 ? 'sum' : allNumbers ? 'sum' : 'count';
  const partWords = { this: `this value (“${short(facts.texts[0] || '', 24)}”)`, count: `how many there are (${facts.count})`, sum: `their sum${sumNow == null ? '' : ` (${showNumber(sumNow)})`}` };
  const partRead = part === 'this' ? facts.texts[0] : part === 'count' ? String(facts.count) : sumNow == null ? null : showNumber(sumNow);
  const compareLive = (() => {
    if (!other || partRead == null) return null;
    const value = (label, text) => ({ kind: 'value', label, value: text });
    try {
      const spec = parseCompareSpec({ left: value(other.label || 'The other value', other.text), op: 'equals', as: part === 'this' ? detectCompareKind([partRead, other.text], dateOrder) : 'number', dateOrder, right: [value(partWords[part], partRead)] });
      return { words: compareWords(spec), passed: judgeCompare(spec, []).passed };
    } catch { return { words: '', passed: false }; }
  })();
  const compare = other && partRead != null ? { against: 'other', name: '', part, op: 'equals', plus: 0 } : null;
  const notNow = rules.filter(r => { const l = liveOf(r); return l && !l.passed; }).length + (compare && compareLive && !compareLive.passed ? 1 : 0);
  const toCheck = rules.length + (compare ? 1 : 0);
  const [cardRef, place, drag] = useCardPlace(anchor, 270 + offered.length * 36 + (each ? picked.length * 30 : 0), avoid, controls, item);
  // One heading: what was clicked, then what the check will look at.
  const clickedWords = `You clicked ${pickedCount} ${plural(said.word, pickedCount)}`;
  const firstOnes = `${facts.texts.slice(0, 3).map(t => `“${short(t)}”`).join(', ')}${facts.count > 3 ? ' …' : ''}`;
  const heading = !each && facts.count > pickedCount
    ? `${clickedWords}. There are ${facts.count} like ${pickedCount === 1 ? 'it' : 'them'} on ${paged ? 'this page' : 'the page'}.`
    : `${clickedWords}: ${firstOnes}`;

  return (
    <div ref={cardRef} data-qa-extension="true" style={{ ...cardStyle, ...place }} role="dialog" aria-label="Check these values: what should be true of them">
      <CardMove drag={drag} />
      <div {...drag} style={{ ...cardHead, ...drag.style }}>
        <div style={{ minWidth: 0 }}>
          <div style={hintStyle}>{fromRow ? 'You chose all of them together' : 'Several values, checked together'}</div>
          <div data-testid="values-subject" style={{ ...subjectStyle, fontSize: font.size.md }}>{fromRow ? `${facts.count} ${/\(each with /.test(fromRow) ? `items ${fromRow.slice(fromRow.indexOf('('))}` : 'things alike'}: ${facts.texts.slice(0, 2).map(t => `“${short(t, 22)}”`).join(', ')}${facts.count > 2 ? ' …' : ''}` : heading}</div>
        </div>
        <button type="button" onClick={onClose} title="Close without adding" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
      </div>
      <div style={cardBody}>
        {/* One note, never two that end with the same sentence (usability review, 2026-12-06). */}
        {((joined && !fromRow) || said.mixed) && (
          <div data-testid={said.mixed ? 'values-mixed' : 'values-joined'} role="status" style={noteStyle}>
            {joined && !fromRow ? `You clicked a second value: now checking ${pickedCount} values together. ` : ''}
            {said.mixed ? `These are different kinds of things (${said.mixed}), so few rules fit all of them. ` : ''}
            {said.mixed && said.odd ? `Click the ${said.odd} again to take it out.` : 'Click one again to take it out.'}
          </div>
        )}
        {fromRow && onBack && <div style={{ marginBottom: '6px' }}><button type="button" data-testid="back-to-parts" onClick={onBack} style={linkStyle}>← Back to the parts</button></div>}
        <div role="listbox" aria-label="Which values the check looks at" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }} onMouseLeave={() => onHover(null)}>
          {candidates.map((c, i) => {
            const on = i === selected;
            return (
              <div key={i} role="option" aria-selected={on} onClick={() => onSelect(i)} onMouseEnter={() => onHover(i)}
                style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '5px 8px', border: '1px solid', borderRadius: '8px', cursor: 'pointer', background: on ? chrome.accentSoft : 'transparent', borderColor: on ? chrome.accent : 'transparent' }}>
                <span aria-hidden="true" style={{ width: '10px', height: '10px', borderRadius: '50%', border: '1.5px solid', flexShrink: 0, marginTop: '4px', borderColor: on ? chrome.accent : chrome.borderStrong, background: on ? chrome.accent : 'transparent' }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', color: chrome.text, fontWeight: on ? font.weight.semibold : font.weight.regular }}>{c.title}</span>
                  {c.doubt && <span style={{ display: 'block', color: T.status.warning.dark.fg, fontSize: font.size.xs }}>Not all alike: {c.doubt}. {Array.isArray(c.sample) ? c.sample.slice(0, 2).map(t => `“${short(t, 16)}”`).join(', ') : ''}…</span>}
                </span>
              </div>
            );
          })}
        </div>
        {/* The list continues on other pages of the site: said once, in the card's own words. */}
        {paged && <div data-testid="values-more-pages" role="note" style={{ ...hintStyle, color: T.status.warning.dark.fg, marginTop: '6px' }}>{MORE_PAGES_LINE}</div>}
        {each && (
          <div style={{ marginTop: '6px' }} aria-label="The values you clicked, and what each is called">
            {picked.map((p, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '2px 0' }}>
                <span style={{ color: chrome.muted, fontSize: font.size.xs, width: '12px', flexShrink: 0, ...tabular }}>{i + 1}</span>
                <input value={p.label} onChange={e => onLabel(i, e.target.value)} placeholder={`Name it (the ${ordinal(i + 1)})`} aria-label={`What the ${ordinal(i + 1)} value is called`} title={p.label} style={{ ...inputStyle, flex: 1, minWidth: 0, textOverflow: 'ellipsis' }} />
                <span style={{ flexShrink: 0, maxWidth: '74px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: chrome.subtle, fontSize: font.size.xs }} title={facts.texts[i] || ''}>{facts.texts[i] ? `“${facts.texts[i]}”` : 'shows nothing now'}</span>
              </div>
            ))}
          </div>
        )}
        <div style={{ marginTop: '8px' }}>
          {offered.length > 0 && <div data-testid="card-how" style={{ ...hintStyle, color: chrome.muted, marginBottom: '2px' }}>Tick what must be true of these values every time this test runs. Then press “Add check”.</div>}
          {offered.map(id => {
            const on = !!ticked[id];
            const live = id === 'contains' && !contains ? null : liveOf(rulesBy[id].rule);
            return (
              <label key={id} style={{ ...rowStyle, cursor: 'pointer' }}>
                <input type="checkbox" checked={on} onChange={() => setTicked(t => ({ ...t, [id]: !t[id] }))} style={checkboxStyle} />
                <span style={{ flex: 1, minWidth: 0, color: chrome.text, wordBreak: 'break-word' }}>{rulesBy[id].label}{id === 'contains' && <input value={word == null ? common : word} placeholder="a word" aria-label="The word each one contains" onClick={e => e.preventDefault()} onChange={e => { setWord(e.target.value); setTicked(t => ({ ...t, contains: !!e.target.value.trim() })); }} style={{ ...inputStyle, width: '110px', marginLeft: '6px' }} />}</span>
                {live && <span style={nowStyle(live.passed, on)} title={live.passed ? 'True on the page now' : `Not true now: ${live.actual}`}>{on ? (live.passed ? '✓ true now' : '✗ not now') : (live.passed ? 'true now' : 'not true now')}</span>}
              </label>
            );
          })}
          {other && compareLive && (
            <div style={rowStyle}>
              <input type="checkbox" checked readOnly onChange={onClearOther} onClick={onClearOther} style={checkboxStyle} aria-label="Remove this comparison" />
              <span style={{ flex: 1, minWidth: 0, color: chrome.text, wordBreak: 'break-word' }}>{capitalize(compareLive.words) || 'Compared with the other value'}</span>
              <span style={nowStyle(compareLive.passed, true)}>{compareLive.passed ? '✓ true now' : '✗ not now'}</span>
            </div>
          )}
        </div>
        {!other && (
          <div style={{ marginTop: '9px' }}>
            <button type="button" onClick={onPickOther} style={{ ...linkStyle, color: pickingOther ? T.status.warning.dark.fg : chrome.accentText }}>{pickingOther ? 'Now click the other value on the page…' : 'Compare with another value on the page'}</button>
          </div>
        )}
        <div style={{ ...hintStyle, marginTop: '9px' }}>Click another value to add it, or one of them again to take it out. More rules can be added later on the test’s page.</div>
      </div>
      {notNow > 0 && <div role="alert" style={cardWarn}>Not true on the page now. A run would fail here unless the page changes first.</div>}
      {ticked.contains && offered.includes('contains') && !contains && <div role="alert" style={cardWarn}>Type the word each one must contain.</div>}
      {toCheck === 0 && <div style={{ ...cardWarn, color: chrome.muted }}>Nothing is ticked. The test will keep these values and check nothing about them until you add a rule on the test’s page.</div>}
      {line.doubt && !each && <div role="alert" style={cardWarn}>This takes in values that are not like the ones you clicked. Look at the outlines on the page.</div>}
      <div style={cardFoot}>
        <button type="button" onClick={onClose} style={secondaryButton}>Cancel</button>
        <button type="button" onClick={() => onAdd({ rules, pages: null, compare, notNow: notNow > 0 })} style={toCheck === 0 ? secondaryButton : primaryButton}>{toCheck === 0 ? 'Keep values without a check' : notNow > 0 ? 'Add anyway' : 'Add check'}</button>
      </div>
    </div>
  );
}
