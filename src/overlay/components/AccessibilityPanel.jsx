import React, { useState, useMemo } from 'react';
import { T, alpha, chrome, fontStack, monoStack, radius, font, darkSurface, chromeBtn, chromeIconBtn, darkBadge, tabular } from '../../design/ui.js';
import { judgeA11y, knownKey, STANDARDS, FAIL_ON } from '../../replay/a11yCheck.js';
import Icon from './Icons.jsx';
import PartList, { linkButtonStyle } from './PartList.jsx';

// "Page is accessible": what to scan (the whole page, or a part chosen in its parent chain),
// against which standard, and what fails the test. The scan runs live (axe-core, in the
// content script) and its problems are listed in plain words, worst first; any problem can
// be accepted as known, so only NEW problems fail the test later.
//
// props: scope 'page' | 'part', levels/shown/selected (when a part was clicked), standard,
// failOn, scan { status: 'scanning' | 'done' | 'error', summary?, error? }, handlers
// onSelect, onHover, onShowAll, onWholePage, onStandard, onFailOn, onHoverPlace, onAdd, onClose.
const IMPACT_TONE = { critical: 'danger', serious: 'danger', moderate: 'warning', minor: 'neutral' };

export default function AccessibilityPanel({ scope, levels, shown, selected, standard, failOn, scan, onSelect, onHover, onShowAll, onWholePage, onStandard, onFailOn, onHoverPlace, onAdd, onClose }) {
  const [accepted, setAccepted] = useState(() => new Set());   // rule ids accepted as known
  const [showReview, setShowReview] = useState(false);
  // The standard and how strict: there for those who know them, not the first thing read.
  const [more, setMore] = useState(false);
  const summary = scan?.summary || null;

  const known = useMemo(() => {
    if (!summary) return [];
    return summary.problems.filter(p => accepted.has(p.rule)).flatMap(p => p.allWhere.map(w => knownKey(p.rule, w)));
  }, [summary, accepted]);
  const judged = useMemo(() => (summary ? judgeA11y(summary, { standard, failOn, known }) : null), [summary, standard, failOn, known]);
  const acceptedProblems = summary ? summary.problems.filter(p => accepted.has(p.rule)) : [];
  const toggleAccept = (rule) => setAccepted(prev => { const next = new Set(prev); next.has(rule) ? next.delete(rule) : next.add(rule); return next; });
  const part = scope === 'part' && levels && levels[selected];

  return (
    <div data-qa-extension="true" style={panelStyle} role="dialog" aria-label="Accessibility: choose what to look at">
      <div style={headerStyle}>
        <span style={{ fontWeight: font.weight.semibold, fontSize: font.size.base, color: chrome.text, letterSpacing: '-0.01em' }}>No serious accessibility problems</span>
        <button type="button" onClick={onClose} title="Close without adding" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
      </div>

      <div style={bodyStyle}>
        <div data-testid="a11y-what" style={{ fontSize: font.size.xs, color: chrome.muted, lineHeight: 1.5, marginBottom: '10px' }}>Looks for common problems that make a page hard to use for people who cannot see well, or who use a keyboard or a screen reader: an image with no description, text too pale to read, a button with no name.</div>
        <div style={sectionTitleStyle}>What to check?</div>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', color: chrome.text, marginBottom: levels?.length ? '8px' : 0 }}>
          <input type="radio" name="a11y-scope" checked={scope === 'page'} onChange={onWholePage} style={radioInputStyle} /> The whole page
        </label>
        {levels?.length > 0 && (
          <>
            <div style={{ fontSize: font.size.xs, color: chrome.muted, margin: '2px 0 6px' }}>Or only a part of it:</div>
            <div style={{ opacity: scope === 'part' ? 1 : 0.75 }}>
              <PartList levels={levels} shown={shown} selected={scope === 'part' ? selected : -1} onSelect={onSelect} onHover={onHover} onShowAll={onShowAll} />
            </div>
          </>
        )}

        <div style={{ marginTop: '12px' }}>
          <button type="button" onClick={() => setMore(v => !v)} aria-expanded={more} style={linkButtonStyle}>{more ? 'Fewer choices' : 'More choices'}</button>
          {!more && <span style={{ fontSize: font.size.xs, color: chrome.subtle, marginLeft: '8px' }}>{standard === 'wcag21aa' && failOn === 'serious' ? 'Using the recommended rules.' : 'Using the rules you chose.'}</span>}
        </div>
        {more && (
        <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
          <label style={fieldLabelStyle}>Which rules (the standard)
            <select value={standard} onChange={e => onStandard(e.target.value)} style={selectStyle} aria-label="Standard">
              {Object.entries(STANDARDS).map(([k, s]) => <option key={k} value={k}>{k === 'wcag21aa' ? `Recommended (${s.label})` : s.label}</option>)}
            </select>
          </label>
          <label style={fieldLabelStyle}>The test fails on
            <select value={failOn} onChange={e => onFailOn(e.target.value)} style={selectStyle} aria-label="Fail the test on">
              {Object.entries(FAIL_ON).map(([k, f]) => <option key={k} value={k}>{({ critical: 'The worst problems only', serious: 'Serious problems (recommended)', all: 'Every problem, small ones too' })[k] || f.label}</option>)}
            </select>
          </label>
        </div>
        )}

        <div style={{ ...sectionTitleStyle, marginTop: '16px' }}>What it finds now {part ? `in ${part.title}` : 'on the page'}</div>
        {(!scan || scan.status === 'scanning') && <div style={noteStyle} role="status">Looking at the page…</div>}
        {scan?.status === 'error' && <div style={{ ...noteStyle, color: T.status.danger.dark.fg }} role="alert">{scan.error}</div>}
        {judged && (
          <>
            <Group title={`Problems that would fail the test: ${judged.failing.length}`} tone={judged.failing.length ? 'danger' : 'neutral'} empty="None now. The test would pass." problems={judged.failing} accepted={accepted} onAccept={toggleAccept} onHoverPlace={onHoverPlace} more={more} />
            <Group title={`Smaller problems (the test passes and tells you): ${judged.warnings.length}`} tone={judged.warnings.length ? 'warning' : 'neutral'} problems={judged.warnings} accepted={accepted} onAccept={toggleAccept} onHoverPlace={onHoverPlace} />
            {acceptedProblems.length > 0 && <Group title={`Accepted as known: ${acceptedProblems.length}`} tone="neutral" problems={acceptedProblems.map(p => ({ ...p, words: `${p.count} known: ${p.help.replace(/\.$/, '')}` }))} accepted={accepted} onAccept={toggleAccept} onHoverPlace={onHoverPlace} hint="Listed in the results, but they do not fail or warn. A new place with the same problem still does." />}
            {judged.review.length > 0 && (
              <div style={{ marginTop: '12px' }}>
                <button type="button" onClick={() => setShowReview(v => !v)} style={linkButtonStyle} aria-expanded={showReview}>{showReview ? 'Hide' : 'Show'} {judged.review.length} {judged.review.length === 1 ? 'thing' : 'things'} a person should check</button>
                {showReview && <Group title="Needs a person to check" tone="neutral" problems={judged.review} onHoverPlace={onHoverPlace} hint="These could not be decided without a person (for example text over an image). They never fail the test." />}
              </div>
            )}
          </>
        )}
        <div style={{ ...noteStyle, marginTop: '14px' }}>A check like this finds about a third to a half of such problems. Trying the page with a keyboard and a screen reader finds the rest.</div>
      </div>

      <div style={footerStyle}>
        <span style={{ fontSize: font.size.sm, ...tabular, color: !judged ? chrome.muted : judged.passed ? T.status.success.dark.fg : T.status.danger.dark.fg }}>
          {!judged ? 'Looking at the page…' : judged.passed ? 'Would pass now' : `Would fail now: ${judged.failing.length} ${judged.failing.length === 1 ? 'problem' : 'problems'}`}
        </span>
        <span style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={onClose} style={secondaryButtonStyle}>Cancel</button>
          <button type="button" disabled={!judged} onClick={() => onAdd({ standard, failOn, known })} style={{ ...primaryButtonStyle, opacity: judged ? 1 : 0.5 }}>Add check</button>
        </span>
      </div>
    </div>
  );
}

function Group({ title, tone, problems, empty, accepted, onAccept, onHoverPlace, hint, more = false }) {
  if (!problems.length && !empty) return null;
  return (
    <div style={{ marginTop: '10px' }}>
      <div style={{ ...groupTitleStyle, color: tone === 'danger' ? T.status.danger.dark.fg : tone === 'warning' ? T.status.warning.dark.fg : chrome.muted }}>{title}</div>
      {hint && <div style={{ fontSize: '10.5px', color: chrome.subtle, marginBottom: '4px' }}>{hint}</div>}
      {!problems.length && <div style={{ fontSize: font.size.xs, color: chrome.subtle }}>{empty}</div>}
      {problems.map(p => <Problem key={p.rule} p={p} accepted={accepted} onAccept={onAccept} onHoverPlace={onHoverPlace} more={more} />)}
    </div>
  );
}

function Problem({ p, accepted, onAccept, onHoverPlace, more = false }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={problemStyle}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
        <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} aria-label={open ? 'Hide where' : 'Show where'} style={{ ...chromeIconBtn({ size: 20 }), marginTop: '-1px', transform: open ? 'rotate(90deg)' : 'none' }}><Icon name="chevronRight" size={11} /></button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: chrome.text, wordBreak: 'break-word' }}>{p.words.charAt(0).toUpperCase() + p.words.slice(1)}</div>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '3px', flexWrap: 'wrap' }}>
            <span style={darkBadge(IMPACT_TONE[p.impact] || 'neutral')} title={p.criteria?.length ? `WCAG ${p.criteria.join(', ')}` : undefined}>{({ critical: 'very serious', serious: 'serious', moderate: 'medium', minor: 'small' })[p.impact] || p.impact}</span>
            {p.criteria?.length > 0 && more && <span style={{ fontSize: '10.5px', color: chrome.subtle }}>WCAG {p.criteria.join(', ')}</span>}
            {p.helpUrl && /^https:\/\//i.test(p.helpUrl) && <a href={p.helpUrl} target="_blank" rel="noopener noreferrer" style={{ ...linkButtonStyle, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>How to fix <Icon name="external" size={10} /></a>}
          </div>
        </div>
        {onAccept && (
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: chrome.muted, flexShrink: 0, cursor: 'pointer' }} title="Accept today's places as known: they will not fail or warn; a new place still does">
            <input type="checkbox" checked={accepted.has(p.rule)} onChange={() => onAccept(p.rule)} aria-label={accepted.has(p.rule) ? `Stop accepting as known: ${p.words}` : `Accept as known: ${p.words}`} style={checkboxStyle} /> Known
          </label>
        )}
      </div>
      {open && (
        <ul style={{ listStyle: 'none', margin: '6px 0 0 28px', padding: 0 }} onMouseLeave={() => onHoverPlace(null)}>
          {p.nodes.map((n, i) => (
            <li key={i} onMouseEnter={() => onHoverPlace(n.where)} style={{ padding: '4px 0', borderTop: `1px solid ${chrome.border}` }}>
              <div style={{ fontFamily: monoStack, fontSize: '10.5px', color: chrome.muted, wordBreak: 'break-all' }}>{n.html}</div>
              {n.detail && <div style={{ fontSize: '10.5px', color: T.status.warning.dark.fg, marginTop: '2px' }}>{n.detail}</div>}
            </li>
          ))}
          {p.count > p.nodes.length && <li style={{ fontSize: '10.5px', color: chrome.subtle, padding: '4px 0' }}>and {p.count - p.nodes.length} more</li>}
        </ul>
      )}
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
const bodyStyle = { flex: 1, overflowY: 'auto', padding: '12px 14px', fontSize: font.size.sm };
const sectionTitleStyle = { fontSize: font.size.sm, fontWeight: font.weight.semibold, color: chrome.text, marginBottom: '8px' };
const groupTitleStyle = { fontSize: '10.5px', fontWeight: font.weight.semibold, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '4px' };
const noteStyle = { fontSize: '10.5px', color: chrome.subtle, lineHeight: 1.5 };
const problemStyle = { padding: '7px 0', borderBottom: `1px solid ${chrome.border}`, fontSize: font.size.sm };
const fieldLabelStyle = { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '10.5px', color: chrome.muted, flex: 1, minWidth: '150px' };
const selectStyle = { width: 'auto', height: '28px', background: chrome.deep, color: T.neutral[200], border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.sm, fontSize: '11.5px', padding: '0 6px', fontFamily: fontStack };
const checkboxStyle = { width: '13px', height: '13px', minWidth: 0, margin: 0, padding: 0, accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'checkbox', cursor: 'pointer' };
const radioInputStyle = { width: '13px', height: '13px', margin: 0, accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'radio', cursor: 'pointer' };
const footerStyle = { padding: '10px 12px', borderTop: `1px solid ${chrome.border}`, background: chrome.raised, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexShrink: 0 };
const primaryButtonStyle = { ...chromeBtn({ solid: true }), height: '30px', padding: '0 12px', fontWeight: font.weight.semibold, boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}` };
const secondaryButtonStyle = { ...chromeBtn(), height: '30px', padding: '0 12px', color: chrome.text, border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03) };
