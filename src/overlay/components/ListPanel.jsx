import React, { useState, useMemo } from 'react';
import { T, alpha, chrome, fontStack, radius, font, darkSurface, chromeBtn, chromeIconBtn, tabular } from '../../design/ui.js';
import { evaluateListRule, listRuleWords, orderWords } from '../../replay/listCheck.js';
import { DATE_OPS, OPS_WITHOUT_EXPECTED, parseNumber, showNumber } from '../../replay/valueCompare.js';
import { parseCompareSpec, judgeCompare, compareWords, COMPARE_OPS, detectCompareKind } from '../../replay/compareCheck.js';
import { fillRemembered } from '../../recorder/remember.js';
import { COMPARE_CHOICES, EXPECTED_HINT } from './compareChoices.js';
import { patternFromMarks, exampleWithMarks } from '../../services/stepWords.js';
import { execPattern } from '../../replay/valueCompare.js';
import { linkButtonStyle } from './PartList.jsx';
import Icon from './Icons.jsx';

// "Values…": the person selects values by clicking them. After the first click the panel
// lists what that value stands for (the column, the cards, only itself); every further
// click on the page adds a value or takes one out, and the lines become "all N like the
// ones you clicked" and "only the ones you clicked". WHAT SHOULD BE TRUE of them is
// optional here: their order, a sequence, what each says, that none repeats, how many, a
// sum, one against another. A selection saved with nothing ticked gets its validations on
// the platform. "Compare with another value" is about a value OUTSIDE the selection (the
// next click chooses it) or one remembered earlier. Every ticked rule shows at once
// whether it holds on the page now. The content script owns the elements; this panel
// gets their words and texts.
//
// More props: picked [{ label }] (the values of "only these", to name), pickedCount,
// other ({ label, text } or null), pickingOther, onLabel(i, text), onPickOther, onClearOther.
//
// props: candidates [{ title }], selected, facts { texts, count, by, order, columns? },
// table ({ column, columns [{ index, label }], keyIndex, keyText, cellText } or null),
// clickedText, dateOrder, remembered, next ({ label } or null), pickingNext, handlers
// onSelect, onHover, onPickNext, onClearNext, onAdd({ rules, pages }), onClose.
const BY_WORDS = [['number', 'as numbers'], ['text', 'as text'], ['date', 'as dates']];

const PAIR_OPS = [['equals', 'is the same as'], ['notEquals', 'is not the same as'], ['gt', 'is more than'], ['gte', 'is at least'], ['lt', 'is less than'], ['lte', 'is at most'], ['contains', 'contains']];
const COMPARE_WORDS = { equals: 'is', notEquals: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most', before: 'is before', after: 'is after', contains: 'contains' };
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`;

export default function ListPanel({ side = 'right', onSide = () => {}, candidates, selected, facts, table, clickedText = '', dateOrder = 'mdy', remembered = {}, next, pickingNext, picked = [], pickedCount = 1, other = null, pickingOther = false, pickingOut = false, onPickOut = () => {}, onLabel = () => {}, onPickOther = () => {}, onClearOther = () => {}, onSelect, onHover, onPickNext, onClearNext, onAdd, onClose }) {
  const each = !!(candidates[selected] && candidates[selected].each);
  const nameOf = (i) => (picked[i] && picked[i].label) || `the ${ordinal(i + 1)}`;
  // The numbers the values read as now, when they all do: for the sum and the sequence.
  const numbers = facts.texts.map(t => parseNumber(t));
  const allNumbers = numbers.length > 0 && numbers.every(n => n != null);
  const sumNow = allNumbers ? numbers.reduce((a, b) => a + b, 0) : null;
  const stepNow = allNumbers && numbers.length > 1 && numbers.every((n, i) => i === 0 || Math.abs((n - numbers[i - 1]) - (numbers[1] - numbers[0])) < 1e-9) && numbers[1] !== numbers[0] ? numbers[1] - numbers[0] : 1;
  // Which one is the sum of the others now (the total under a subtotal and a tax), if one is.
  const sumOfOthers = allNumbers && numbers.length >= 3 ? numbers.findIndex((n, i) => Math.abs(n - (sumNow - n)) < 0.005) : -1;
  // The shape every value has, with its numbers left open (“$…”): made from the first
  // value, offered when all of them fit it. No pattern to write.
  const shape = useMemo(() => {
    const first = facts.texts[0] || '';
    if (facts.texts.length < 2 || first.length > 60 || !/\d/.test(first)) return null;
    const marks = Array.from(first.matchAll(/\d[\d.,]*\d|\d/g)).map(m => ({ start: m.index, end: m.index + m[0].length, kind: 'number' }));
    const like = exampleWithMarks(first, marks);
    if (!marks.length || like.replace(/…/g, '').trim() === '') return null;
    const pattern = patternFromMarks(first, marks);
    const fits = facts.texts.every(t => { try { const r = execPattern(pattern, t.slice(0, 200)); return r.ok && !!r.match; } catch { return false; } });
    return fits ? { pattern, like } : null;
  }, [facts.texts.join('\u0001')]);
  const dated = (rule) => (rule.by === 'date' || DATE_OPS.includes(rule.op) ? { ...rule, dateOrder } : (() => { const { dateOrder: _drop, ...rest } = rule; return rest; })());
  // What each kind of rule starts as, from what the list reads now.
  const starts = useMemo(() => ({
    sorted: dated({ kind: 'sorted', by: facts.by, direction: facts.order === 'desc' ? 'desc' : 'asc' }),
    every: { kind: 'every', op: 'contains', value: '' },
    none: { kind: 'none', op: 'contains', value: '' },
    some: { kind: 'some', op: 'equals', value: clickedText },
    unique: { kind: 'unique' },
    count: { kind: 'count', op: 'equals', value: facts.count },
    sequence: { kind: 'sequence', step: stepNow },
    exact: { kind: 'exact', values: facts.texts.slice(0, 30) },
    same: { kind: 'same' },
    sum: { kind: 'sum', op: 'equals', value: sumNow == null ? '' : showNumber(sumNow) },
    total: { kind: 'total', which: each ? (sumOfOthers >= 0 ? sumOfOthers + 1 : Math.max(1, facts.count)) : (sumOfOthers === 0 ? 'first' : 'last') },
    ...(shape ? { shape: { kind: 'every', op: 'matches', value: shape.pattern, like: shape.like } } : {}),
    pair: { kind: 'pair', a: 1, op: 'equals', b: Math.min(2, Math.max(1, facts.count)) },
    ...(table && table.keyIndex != null ? { row: { kind: 'row', where: { index: table.keyIndex, op: 'equals', value: table.keyText }, op: 'equals', value: table.cellText } } : {}),
  }), [facts.by, facts.order, facts.count, clickedText, table && table.keyIndex, table && table.keyText, table && table.cellText, stepNow, sumNow, sumOfOthers, shape && shape.pattern, each, facts.texts.join('\u0001')]);
  const [ticked, setTicked] = useState({});
  // "Compare with another value": against a value outside the selection, or one remembered earlier.
  const [compareOn, setCompareOn] = useState(false);
  const [against, setAgainst] = useState('other');
  const [comparePart, setComparePart] = useState(null);
  const [compareOp, setCompareOp] = useState('equals');
  const [compareName, setCompareName] = useState('');
  const [comparePlus, setComparePlus] = useState('');
  const [morePages, setMorePages] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [showGroups, setShowGroups] = useState(false);
  const [maxPages, setMaxPages] = useState(10);

  const toggle = (id) => setTicked(prev => { const n = { ...prev }; if (n[id]) delete n[id]; else n[id] = { ...starts[id], ...(starts[id].where ? { where: { ...starts[id].where } } : {}) }; return n; });
  const change = (id, patch) => setTicked(prev => ({ ...prev, [id]: dated({ ...prev[id], ...patch }) }));
  const changeOp = (id, op) => setTicked(prev => {
    const base = { ...prev[id], op };
    if (OPS_WITHOUT_EXPECTED.includes(op)) delete base.value; else if (base.value == null) base.value = '';
    return { ...prev, [id]: dated(base) };
  });
  const changeWhere = (patch) => setTicked(prev => ({ ...prev, row: { ...prev.row, where: { ...prev.row.where, ...patch } } }));

  // The items as the replay will see them: each with the text of the row's key column.
  const whereTexts = ticked.row && facts.columns ? facts.columns[ticked.row.where.index] || [] : [];
  const items = facts.texts.map((text, i) => ({ text, where: [whereTexts[i] ?? null] }));
  const filled = (rule) => {
    const r = { ...rule, ...(typeof rule.value === 'string' ? { value: fillRemembered(rule.value, remembered) } : {}) };
    if (r.kind === 'row') r.where = { ...r.where, selector: 'key', value: fillRemembered(String(r.where.value ?? ''), remembered) };
    return r;
  };
  // Values clicked one by one read by their names in a sentence ("Total is the sum of the others").
  const eachSpec = each ? { each: picked.map(p => ({ label: p.label || '', locators: ['x'] })) } : {};
  const liveOf = (rule) => { const r = filled(rule); return evaluateListRule(r, items, { rules: [r], ...eachSpec }); };
  const wordsOf = (rule) => listRuleWords(rule.kind === 'row' ? { ...rule, where: { ...rule.where, label: table.columns.find(c => c.index === rule.where.index)?.label } } : rule, { ...eachSpec, part: table ? { label: table.column.label } : null });

  const complete = (rule) => {
    if (['unique', 'sorted', 'count', 'sequence', 'exact', 'same', 'total'].includes(rule.kind)) return true;
    if (rule.kind === 'every' && rule.like) return true;
    if (rule.kind === 'pair') return Number(rule.a) !== Number(rule.b);
    if (rule.kind === 'sum') return String(rule.value ?? '').trim() !== '';
    if (rule.kind === 'row' && String(rule.where.value ?? '').trim() === '') return false;
    return OPS_WITHOUT_EXPECTED.includes(rule.op) || String(rule.value ?? '').trim() !== '';
  };
  const rules = Object.values(ticked);
  const rememberedNames = Object.keys(remembered);

  // What of the selection is compared: the one value itself, how many there are, or their sum.
  const single = each && facts.count === 1;
  // What it starts as: for one value, the value; for several, whichever the other value
  // already equals (it says "4 results" over 4 cards: how many; a total under a column: their sum).
  const otherNumber = against === 'other' && other ? parseNumber(other.text) : against === 'remembered' && (compareName || rememberedNames[0]) ? parseNumber(remembered[compareName || rememberedNames[0]]) : null;
  const guess = otherNumber == null ? null : otherNumber === facts.count ? 'count' : sumNow != null && Math.abs(otherNumber - sumNow) < 1e-6 ? 'sum' : null;
  const part = comparePart || (single ? 'this' : guess || 'count');
  const partWords = { this: `this value (${facts.texts[0] ? `“${facts.texts[0].slice(0, 24)}”` : 'empty'})`, count: `how many there are (${facts.count})`, sum: `their sum${sumNow == null ? '' : ` (${showNumber(sumNow)})`}` };
  const partRead = part === 'this' ? facts.texts[0] : part === 'count' ? String(facts.count) : sumNow == null ? null : showNumber(sumNow);
  const name = compareName || rememberedNames[0] || '';
  const otherRead = against === 'other' ? (other ? other.text : null) : (name ? String(remembered[name] ?? '') : null);
  const compareKind = part === 'this' && otherRead != null ? (against === 'remembered' && Number(comparePlus) ? 'number' : detectCompareKind([partRead, otherRead], dateOrder)) : 'number';
  const opNow = COMPARE_OPS[compareKind].includes(compareOp) ? compareOp : 'equals';
  // The comparison as a run will judge it, on what the page reads now.
  const compareLive = (() => {
    if (!compareOn || otherRead == null || partRead == null) return null;
    const value = (label, text) => ({ kind: 'value', label, value: text });
    const plus = Number(comparePlus);
    try {
      const spec = against === 'other'
        ? parseCompareSpec({ left: value(other.label || 'The other value', otherRead), op: opNow, as: compareKind, dateOrder, right: [value(partWords[part], partRead)] })
        : parseCompareSpec({ left: value(partWords[part], partRead), op: opNow, as: compareKind, dateOrder, right: [value(`what ${name.toLowerCase().replace(/_+/g, ' ')} was`, otherRead), ...(Number.isFinite(plus) && plus !== 0 ? [{ ...value(String(Math.abs(plus)), String(Math.abs(plus))), sign: plus < 0 ? '-' : '+' }] : [])] });
      const judged = judgeCompare(spec, []);
      return { words: compareWords(spec), passed: judged.passed, reason: judged.reason, left: judged.left, total: judged.total };
    } catch (e) { return { words: '', passed: false, reason: String(e.message) }; }
  })();
  const compareReady = !compareOn || (against === 'other' ? !!other : !!name) && partRead != null;
  const compare = compareOn && compareReady ? { against, name, part, op: opNow, plus: against === 'remembered' ? Number(comparePlus) || 0 : 0 } : null;
  const ready = rules.every(complete) && compareReady && !(morePages && !next);

  const compareLine = (id, rule) => (
    <span style={lineStyle}>
      <select value={rule.op} onChange={e => changeOp(id, e.target.value)} aria-label="How it should compare" style={selectStyle}>
        {COMPARE_CHOICES.map(([op, words]) => <option key={op} value={op}>{words}</option>)}
      </select>
      {!OPS_WITHOUT_EXPECTED.includes(rule.op) && <input value={rule.value ?? ''} onChange={e => change(id, { value: e.target.value })} placeholder={EXPECTED_HINT[rule.op] || 'what you expect'} aria-label="What you expect" style={{ ...smallInputStyle, flex: 1, minWidth: 0 }} />}
    </span>
  );
  const row = (id, label, editors, { preview = false } = {}) => {
    const rule = ticked[id];
    const live = rule && complete(rule) ? liveOf(rule) : null;
    // A suggestion says whether it is true now before it is ticked.
    const before = !rule && preview && starts[id] && complete(starts[id]) ? liveOf(starts[id]) : null;
    return (
      <div key={id} style={{ ...factRowStyle, flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', flex: 1, minWidth: 0 }}>
          <input type="checkbox" checked={!!rule} onChange={() => toggle(id)} style={checkboxStyle} />
          <span style={{ color: chrome.text, wordBreak: 'break-word' }}>{rule && complete(rule) && JSON.stringify(rule) !== JSON.stringify(starts[id]) ? capitalize(wordsOf(rule)) : label}</span>
        </label>
        {live && <span style={{ fontSize: '10.5px', flexShrink: 0, color: live.passed ? T.status.success.dark.fg : T.status.danger.dark.fg }} title={live.passed ? 'True on the page now' : `Not true now: ${live.actual}`}>{live.passed ? '✓ true now' : '✗ not now'}</span>}
        {before && <span style={{ fontSize: '10.5px', flexShrink: 0, color: chrome.subtle }}>{before.passed ? 'true now' : 'not true now'}</span>}
        {rule && editors && editors(rule)}
        {live && !live.passed && <span style={{ ...lineStyle, color: chrome.subtle, fontSize: font.size.xs }}>Now: {live.actual}</span>}
      </div>
    );
  };

  // The rows, by id, so the few that fit can be offered first and the rest sit under "More checks".
  const ROWS = {
    sorted: () => row('sorted', `They are sorted ${orderWords(starts.sorted.by, starts.sorted.direction)}`, (rule) => (
      <span style={lineStyle}>
        <select value={rule.direction} onChange={e => change('sorted', { direction: e.target.value })} aria-label="Which way" style={selectStyle}>
          <option value="asc">{orderWords(rule.by, 'asc')}</option>
          <option value="desc">{orderWords(rule.by, 'desc')}</option>
        </select>
        <select value={rule.by} onChange={e => change('sorted', { by: e.target.value })} aria-label="Read as" style={selectStyle}>
          {BY_WORDS.map(([by, words]) => <option key={by} value={by}>{words}</option>)}
        </select>
      </span>
    ), { preview: true }),
    shape: () => (starts.shape ? row('shape', `Each one reads like “${starts.shape.like}”`, null, { preview: true }) : null),
    every: () => row('every', 'Every one… (contains a word, is more than a number)', (rule) => compareLine('every', rule)),
    none: () => row('none', 'None of them…', (rule) => compareLine('none', rule)),
    some: () => row('some', 'At least one of them…', (rule) => compareLine('some', rule)),
    unique: () => row('unique', 'No two are the same', null, { preview: true }),
    count: () => row('count', `There are ${facts.count} of them`, (rule) => (
      <span style={lineStyle}>
        <select value={rule.op} onChange={e => change('count', { op: e.target.value })} aria-label="How many" style={selectStyle}>
          <option value="equals">exactly</option>
          <option value="gte">at least</option>
          <option value="lte">at most</option>
        </select>
        <input type="number" min="0" value={rule.value} onChange={e => change('count', { value: Math.max(0, Number(e.target.value) || 0) })} aria-label="Number" style={{ ...smallInputStyle, width: '64px' }} />
      </span>
    )),
    sequence: () => row('sequence', `They are in sequence${allNumbers && facts.count > 1 ? `: each ${showNumber(Math.abs(stepNow))} ${stepNow < 0 ? 'less' : 'more'} than the one before` : ' (1, 2, 3…)'}`, (rule) => (
      <span style={lineStyle}>
        <span style={{ color: chrome.muted, fontSize: font.size.xs, flexShrink: 0 }}>each is the one before plus</span>
        <input type="number" step="any" value={rule.step} onChange={e => change('sequence', { step: Number(e.target.value) || 1 })} aria-label="The step from one to the next" style={{ ...smallInputStyle, width: '64px' }} />
      </span>
    ), { preview: true }),
    exact: () => row('exact', `Exactly these ${facts.count}, in this order`, null),
    same: () => row('same', 'They are all the same', null, { preview: true }),
    sum: () => row('sum', `They add up to${sumNow == null ? '…' : ` ${showNumber(sumNow)}`}`, (rule) => (
      <span style={lineStyle}>
        <select value={rule.op} onChange={e => change('sum', { op: e.target.value })} aria-label="How the sum compares" style={selectStyle}>
          <option value="equals">exactly</option>
          <option value="gte">at least</option>
          <option value="lte">at most</option>
        </select>
        <input value={rule.value ?? ''} onChange={e => change('sum', { value: e.target.value })} placeholder="a number" aria-label="What they add up to" style={{ ...smallInputStyle, flex: 1, minWidth: 0 }} />
      </span>
    )),
    total: () => (facts.count > 1 ? row('total', each && sumOfOthers >= 0 ? `${capitalize(nameOf(sumOfOthers))} is the sum of the others` : 'One is the sum of the others', (rule) => (
      <span style={lineStyle}>
        <select value={String(rule.which)} onChange={e => change('total', { which: /^\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value })} aria-label="Which one is the sum" style={selectStyle}>
          {each ? picked.map((p, i) => <option key={i} value={String(i + 1)}>{nameOf(i)}</option>) : <><option value="last">the last one</option><option value="first">the first one</option></>}
        </select>
        <span style={{ color: chrome.muted, fontSize: font.size.xs }}>is the sum of the others</span>
      </span>
    ), { preview: true }) : null),
    pair: () => (each && facts.count > 1 ? row('pair', facts.count === 2 ? `${capitalize(nameOf(0))} against ${nameOf(1)}…` : 'One against another…', (rule) => (
      <span style={lineStyle}>
        <select value={String(rule.a)} onChange={e => change('pair', { a: Number(e.target.value) })} aria-label="The value that is judged" style={selectStyle}>{picked.map((p, i) => <option key={i} value={String(i + 1)}>{nameOf(i)}</option>)}</select>
        <select value={rule.op} onChange={e => change('pair', { op: e.target.value })} aria-label="How they compare" style={selectStyle}>{PAIR_OPS.map(([op, words]) => <option key={op} value={op}>{words}</option>)}</select>
        <select value={String(rule.b)} onChange={e => change('pair', { b: Number(e.target.value) })} aria-label="The value it is compared with" style={selectStyle}>{picked.map((p, i) => <option key={i} value={String(i + 1)}>{nameOf(i)}</option>)}</select>
      </span>
    )) : null),
  };
  // What fits these values, the likeliest first. Values clicked one by one are about each
  // other (one is the sum of the others, one against another); a list is about its order,
  // its shape, how many and what they add up to. A rule is offered first only when it
  // could be true: an unsorted list is not offered "sorted".
  const holdsNow = (id) => { try { return !!starts[id] && complete(starts[id]) && liveOf(starts[id]).passed; } catch { return false; } };
  const suggested = (each
    ? [facts.count >= 3 && allNumbers && sumOfOthers >= 0 ? 'total' : null, facts.count === 2 ? 'pair' : null, allNumbers && facts.count >= 3 && sumOfOthers < 0 ? 'sum' : null, starts.shape ? 'shape' : null]
    : [facts.count > 1 && holdsNow('sorted') ? 'sorted' : null, starts.shape ? 'shape' : null, 'count', allNumbers && facts.count > 1 ? 'sum' : null, facts.count > 1 && holdsNow('unique') ? 'unique' : null]
  ).filter(Boolean);
  const others = Object.keys(ROWS).filter(id => !suggested.includes(id));
  const tickedElsewhere = others.some(id => ticked[id]);
  const moreOpen = showMore || tickedElsewhere;
  // Ticked or chosen, and not true on the page now: said above the button.
  const notNow = Object.values(ticked).filter(r => complete(r) && !liveOf(r).passed).length;
  const line = candidates[selected] || {};
  const bestCount = candidates.filter(c => !c.each).length;

  return (
    <div data-qa-extension="true" style={{ ...panelStyle, ...(side === 'left' ? { right: 'auto', left: '12px' } : {}) }} role="dialog" aria-label="Values: choose the values and what should be true of them">
      <div style={headerStyle}>
        <span style={{ fontWeight: font.weight.semibold, fontSize: font.size.base, color: chrome.text, letterSpacing: '-0.01em' }}>Check several values</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
          <button type="button" onClick={onSide} title="Move this panel to the other side of the page" aria-label="Move this panel to the other side of the page" style={{ ...chromeIconBtn(), fontSize: '13px' }}>{side === 'left' ? '→' : '←'}</button>
          <button type="button" onClick={onClose} title="Close without adding" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
        </span>
      </div>

      <div style={bodyStyle}>
        <div style={{ fontSize: font.size.xs, color: chrome.muted, marginBottom: '2px' }}>{pickedCount === 1 ? 'You clicked one value' : `You clicked ${pickedCount} values`}</div>
        <div style={{ fontSize: font.size.xs, color: chrome.subtle, lineHeight: 1.45, marginBottom: '8px' }}>
          {pickedCount === 1 ? 'Click more values on the page to add them: others of the same list, or values in other places.' : 'The ones you clicked carry a dot. Click another to add it, or one of them again to take it out.'}
        </div>
        <div style={sectionTitleStyle}>Which ones should the check look at?</div>
        <div role="listbox" aria-label="Which values the check looks at" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }} onMouseLeave={() => onHover(null)}>
          {candidates.map((c, i) => {
            const on = i === selected;
            // One click can stand for more than one grouping; the first is offered, the rest on request.
            if (!on && !c.each && pickedCount === 1 && !showGroups && candidates.findIndex(x => !x.each) !== i) return null;
            return (
              <div key={i} role="option" aria-selected={on} onClick={() => onSelect(i)} onMouseEnter={() => onHover(i)}
                style={{ ...levelStyle, alignItems: 'flex-start', background: on ? chrome.accentSoft : 'transparent', borderColor: on ? chrome.accent : 'transparent' }}>
                <span aria-hidden="true" style={{ ...radioStyle, marginTop: '4px', borderColor: on ? chrome.accent : chrome.borderStrong, background: on ? chrome.accent : 'transparent' }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', color: chrome.text, fontWeight: on ? font.weight.semibold : font.weight.regular }}>{c.title}</span>
                  {!c.each && Array.isArray(c.sample) && c.sample.length > 0 && <span style={{ display: 'block', color: chrome.subtle, fontSize: font.size.xs, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.sample.map(t => `“${t.length > 18 ? `${t.slice(0, 17)}…` : t}”`).join(', ')}{c.count > c.sample.length ? ', …' : ''}</span>}
                  {c.doubt && <span style={{ display: 'block', color: T.status.warning.dark.fg, fontSize: font.size.xs }}>Not all alike: {c.doubt}.</span>}
                </span>
              </div>
            );
          })}
        </div>
        {pickedCount === 1 && bestCount > 1 && <div style={{ marginTop: '4px' }}><button type="button" onClick={() => setShowGroups(v => !v)} aria-expanded={showGroups} style={linkButtonStyle}>{showGroups ? 'Fewer ways to group' : 'Another way to group them'}</button></div>}
        {each ? (
          <div style={{ marginTop: '8px' }} aria-label="The values you clicked, and what each is called">
            {picked.map((p, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '2px 0' }}>
                <span style={{ color: chrome.muted, fontSize: font.size.xs, width: '14px', flexShrink: 0, ...tabular }}>{i + 1}</span>
                <input value={p.label} onChange={e => onLabel(i, e.target.value)} placeholder={`Name it (the ${ordinal(i + 1)})`} aria-label={`What the ${ordinal(i + 1)} value is called`} style={{ ...smallInputStyle, width: '120px', flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: chrome.subtle, fontSize: font.size.xs }} title={facts.texts[i] || ''}>{facts.texts[i] ? `“${facts.texts[i]}”` : 'shows nothing now'}</span>
              </div>
            ))}
          </div>
        ) : (
          <div style={sampleStyle}>
            {facts.texts.length === 0 && 'No values can be seen here now.'}
            {facts.count > 1 && <button type="button" onClick={onPickOut} style={{ ...secondaryButtonStyle, height: '24px', padding: '0 8px', fontSize: '11px', ...(pickingOut ? { borderColor: chrome.accent, color: chrome.accentText } : {}) }}>{pickingOut ? 'Now click the one to leave out…' : 'Leave one out…'}</button>}
          </div>
        )}

        <div style={{ ...sectionTitleStyle, marginTop: '14px' }}>What should be true of them?</div>
        <div style={{ fontSize: font.size.xs, color: chrome.muted, lineHeight: 1.45, marginBottom: '4px' }}>Tick it here, or save the selection and add it later on the test's page.</div>
        {rememberedNames.length > 0 && <div style={{ fontSize: font.size.xs, color: chrome.subtle, padding: '0 0 4px' }}>Remembered in this test: {rememberedNames.map(n => `{{${n}}}`).join(', ')}. Use one in what you expect.</div>}
        {suggested.map(id => ROWS[id]())}
        <div style={{ marginTop: '10px' }}>
          <button type="button" onClick={() => setShowMore(v => !v)} aria-expanded={moreOpen} style={linkButtonStyle}>{moreOpen ? 'Fewer checks' : 'More checks: every one…, none…, in sequence, exactly these, more pages'}</button>
        </div>
        {moreOpen && others.map(id => ROWS[id]())}

        <div style={{ ...sectionTitleStyle, marginTop: '14px' }}>Compare with another value</div>
        <div style={{ ...factRowStyle, flexWrap: 'wrap', borderBottom: 'none' }}>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', flex: 1, minWidth: 0 }}>
            <input type="checkbox" checked={compareOn} onChange={() => setCompareOn(on => !on)} style={checkboxStyle} />
            <span style={{ color: chrome.text }}>{compareLive && compareLive.words ? capitalize(compareLive.words) : 'Against a value outside the selection, or one remembered earlier'}</span>
          </label>
          {compareLive && <span style={{ fontSize: '10.5px', flexShrink: 0, color: compareLive.passed ? T.status.success.dark.fg : T.status.danger.dark.fg }}>{compareLive.passed ? '✓ true now' : '✗ not now'}</span>}
          {compareOn && (
            <>
              <span style={lineStyle}>
                <select value={against} onChange={e => setAgainst(e.target.value)} aria-label="What to compare with" style={selectStyle}>
                  <option value="other">a value on the page</option>
                  {rememberedNames.length > 0 && <option value="remembered">a value remembered earlier</option>}
                </select>
                {against === 'other'
                  ? <>
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: other ? chrome.text : pickingOther ? chrome.accentText : chrome.muted }}>{other ? `${other.label || 'The value'} “${String(other.text).slice(0, 24)}”` : pickingOther ? 'Now click that value on the page…' : 'Which value?'}</span>
                      <button type="button" onClick={other ? onClearOther : onPickOther} style={{ ...secondaryButtonStyle, height: '24px', padding: '0 8px', fontSize: '11px' }}>{other ? 'Change' : pickingOther ? 'Waiting…' : 'Choose it'}</button>
                    </>
                  : <select value={name} onChange={e => setCompareName(e.target.value)} aria-label="The remembered value" style={{ ...selectStyle, flex: 1, minWidth: 0 }}>{rememberedNames.map(n => <option key={n} value={n}>{`${n.toLowerCase().replace(/_+/g, ' ')} (${String(remembered[n]).slice(0, 20)})`}</option>)}</select>}
              </span>
              <span style={lineStyle}>
                <span style={{ color: chrome.muted, fontSize: font.size.xs, flexShrink: 0 }}>{against === 'other' ? 'it' : ''}</span>
                {against === 'remembered' && (
                  <select value={part} onChange={e => setComparePart(e.target.value)} aria-label="What of the selection" style={selectStyle}>
                    {single && <option value="this">{partWords.this}</option>}
                    {!single && <option value="count">{partWords.count}</option>}
                    {!single && allNumbers && <option value="sum">{partWords.sum}</option>}
                  </select>
                )}
                <select value={opNow} onChange={e => setCompareOp(e.target.value)} aria-label="How they compare" style={selectStyle}>{COMPARE_OPS[compareKind].map(op => <option key={op} value={op}>{COMPARE_WORDS[op]}</option>)}</select>
                {against === 'other' && (
                  <select value={part} onChange={e => setComparePart(e.target.value)} aria-label="What of the selection" style={{ ...selectStyle, flex: 1, minWidth: 0 }}>
                    {single && <option value="this">{partWords.this}</option>}
                    {!single && <option value="count">{partWords.count}</option>}
                    {!single && allNumbers && <option value="sum">{partWords.sum}</option>}
                  </select>
                )}
                {against === 'remembered' && (
                  <>
                    <span style={{ color: chrome.muted, fontSize: font.size.xs, flexShrink: 0 }}>what it was, plus</span>
                    <input type="number" step="any" value={comparePlus} onChange={e => setComparePlus(e.target.value)} placeholder="0" aria-label="A number to add to what it was" style={{ ...smallInputStyle, width: '56px' }} />
                  </>
                )}
              </span>
              {compareLive && !compareLive.passed && <span style={{ ...lineStyle, color: chrome.subtle, fontSize: font.size.xs }}>Now: {compareLive.reason || `it is ${compareLive.left && compareLive.left.shown}${compareLive.total != null ? `, the other side comes to ${compareLive.total}` : ''}`}</span>}
            </>
          )}
        </div>

        {moreOpen && table && starts.row && (
          <>
            <div style={{ ...sectionTitleStyle, marginTop: '14px' }}>Only one row</div>
            {row('row', `The row where ${table.columns.find(c => c.index === table.keyIndex)?.label || 'a column'} is “${table.keyText}”…`, (rule) => (
              <>
                <span style={lineStyle}>
                  <span style={{ color: chrome.muted, fontSize: font.size.xs, flexShrink: 0 }}>where</span>
                  <select value={String(rule.where.index)} onChange={e => changeWhere({ index: Number(e.target.value) })} aria-label="The column the row is found by" style={selectStyle}>
                    {table.columns.filter(c => c.index !== table.column.index).map(c => <option key={c.index} value={String(c.index)}>{c.label}</option>)}
                  </select>
                  <span style={{ color: chrome.muted, fontSize: font.size.xs, flexShrink: 0 }}>is</span>
                  <input value={rule.where.value ?? ''} onChange={e => changeWhere({ value: e.target.value })} placeholder="the row's own value, or {{ORDER_NUMBER}}" aria-label="What the row is found by" style={{ ...smallInputStyle, flex: 1, minWidth: 0 }} />
                </span>
                <span style={lineStyle}>
                  <span style={{ color: chrome.muted, fontSize: font.size.xs, flexShrink: 0 }}>{table.column.label}</span>
                  <select value={rule.op} onChange={e => changeOp('row', e.target.value)} aria-label="How it should compare" style={selectStyle}>
                    {COMPARE_CHOICES.map(([op, words]) => <option key={op} value={op}>{words}</option>)}
                  </select>
                  {!OPS_WITHOUT_EXPECTED.includes(rule.op) && <input value={rule.value ?? ''} onChange={e => change('row', { value: e.target.value })} placeholder={EXPECTED_HINT[rule.op] || 'what you expect'} aria-label="What the row should say" style={{ ...smallInputStyle, flex: 1, minWidth: 0 }} />}
                </span>
              </>
            ))}
          </>
        )}

        {moreOpen && !each && <div style={{ ...sectionTitleStyle, marginTop: '14px' }}>More than one page?</div>}
        {(moreOpen || morePages) && !each && <div style={{ ...factRowStyle, flexWrap: 'wrap', borderBottom: 'none' }}>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', flex: 1, minWidth: 0 }}>
            <input type="checkbox" checked={morePages} onChange={() => { const on = !morePages; setMorePages(on); if (!on) onClearNext(); }} style={checkboxStyle} />
            <span style={{ color: chrome.text }}>Also the next pages of this list</span>
          </label>
          {morePages && (
            <span style={{ ...lineStyle, alignItems: 'center' }}>
              {next
                ? <span style={{ color: chrome.text, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Pressing “{next.label}” for more</span>
                : <span style={{ color: pickingNext ? chrome.accentText : chrome.muted, flex: 1 }}>{pickingNext ? 'Now click the button that shows the next page…' : 'Which button shows the next page?'}</span>}
              <button type="button" onClick={onPickNext} style={{ ...secondaryButtonStyle, height: '24px', padding: '0 8px', fontSize: '11px' }}>{next ? 'Change' : pickingNext ? 'Waiting…' : 'Choose it'}</button>
              <span style={{ color: chrome.muted, fontSize: font.size.xs, flexShrink: 0 }}>up to</span>
              <input type="number" min="2" max="20" value={maxPages} onChange={e => setMaxPages(Math.max(2, Math.min(20, Number(e.target.value) || 2)))} aria-label="Pages at most" style={{ ...smallInputStyle, width: '48px' }} />
              <span style={{ color: chrome.muted, fontSize: font.size.xs, flexShrink: 0 }}>pages</span>
            </span>
          )}
          {morePages && <span style={{ ...lineStyle, color: chrome.subtle, fontSize: font.size.xs }}>The rules then hold for the items of every page together; “true now” above is this page only. The test ends on the last page it read.</span>}
        </div>}
      </div>

      {(notNow > 0 || (compareLive && compare && !compareLive.passed)) && <div role="alert" style={warnStyle}>{notNow + (compareLive && compare && !compareLive.passed ? 1 : 0) === 1 ? 'One of these is' : 'Some of these are'} not true on the page now. A run would fail here unless the page changes first.</div>}
      {line.doubt && !each && <div role="alert" style={warnStyle}>This takes in values that are not like the ones you clicked ({line.doubt}). Look at the outlines on the page.</div>}
      <div style={footerStyle}>
        <span style={{ fontSize: font.size.sm, color: chrome.muted, ...tabular }}>{!ready ? (morePages && !next ? 'Choose the button for the next page' : compareOn && !compareReady ? 'Choose the value to compare with' : 'Say what you expect') : rules.length + (compare ? 1 : 0) === 0 ? 'Nothing ticked: only the selection' : `${rules.length + (compare ? 1 : 0)} to check`}</span>
        <span style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={onClose} style={secondaryButtonStyle}>Cancel</button>
          <button type="button" disabled={!ready} onClick={() => onAdd({ rules: rules.map(r => (r.kind === 'exact' ? { ...r, values: facts.texts.slice(0, 30) } : r)), pages: !each && morePages && next ? { max: maxPages } : null, compare })} style={{ ...primaryButtonStyle, opacity: ready ? 1 : 0.5 }}>{rules.length + (compare ? 1 : 0) === 0 ? 'Save selection' : notNow > 0 || (compareLive && compare && !compareLive.passed) ? 'Add anyway' : 'Add check'}</button>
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
const levelStyle = { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', border: '1px solid', borderRadius: radius.md, cursor: 'pointer', fontSize: font.size.sm };
const radioStyle = { width: '10px', height: '10px', borderRadius: '50%', border: '1.5px solid', flexShrink: 0 };
const sampleStyle = { fontSize: font.size.xs, color: chrome.subtle, marginTop: '6px', wordBreak: 'break-word' };
const factRowStyle = { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 0', borderBottom: `1px solid ${chrome.border}`, fontSize: font.size.sm };
const lineStyle = { display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center', flexBasis: '100%', paddingLeft: '22px', order: 3, minWidth: 0 };
const checkboxStyle = { width: '14px', height: '14px', minWidth: 0, margin: '2px 0 0', padding: 0, flex: '0 0 auto', accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'checkbox', cursor: 'pointer' };
const selectStyle = { width: 'auto', height: '24px', background: chrome.deep, color: T.neutral[200], border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.sm, fontSize: '11px', padding: '0 4px' };
const smallInputStyle = { height: '24px', boxSizing: 'border-box', background: chrome.deep, border: `1px solid ${chrome.borderStrong}`, color: T.neutral[200], padding: '0 6px', borderRadius: radius.sm, fontSize: '11px', outline: 'none', fontFamily: fontStack };
const warnStyle = { padding: '8px 12px', borderTop: `1px solid ${chrome.border}`, color: T.status.warning.dark.fg, fontSize: font.size.xs, lineHeight: 1.4, flexShrink: 0 };
const footerStyle = { padding: '10px 12px', borderTop: `1px solid ${chrome.border}`, background: chrome.raised, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexShrink: 0 };
const primaryButtonStyle = { ...chromeBtn({ solid: true }), height: '30px', padding: '0 12px', fontWeight: font.weight.semibold, boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}` };
const secondaryButtonStyle = { ...chromeBtn(), height: '30px', padding: '0 12px', color: chrome.text, border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03) };
