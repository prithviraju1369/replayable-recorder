import React, { useState } from 'react';
import { T, alpha, chrome, fontStack, monoStack, radius, font, darkSurface, chromeBtn, chromeIconBtn, tabular } from '../../design/ui.js';
import { groupErrors, isKnownError, knownTextFor, evaluateHealthRule, healthRuleWords } from '../../replay/pageHealth.js';
import Icon from './Icons.jsx';

// "Page is healthy…": what is wrong with a page while every step on it still passes. The
// panel shows what it finds on the page NOW (the errors its scripts logged since it
// loaded, images that did not load, how long it took) and the person ticks what the test
// should keep checking. Links are only asked for when the person says so: that sends a
// request for each link of the page.
//
// props: scan { errors [{ kind, text }], heardLate (listening began after the page had
// started loading), images [{ src, alt }], times { loadMs, shownMs },
// links (null until asked: { links, linksChecked, linksLeftOut }), linksBusy }, handlers
// onCheckLinks, onAdd(rules), onClose.
const pathOf = (url) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return String(url || ''); } };
const seconds = (ms) => `${Math.round(Number(ms) / 100) / 10} s`;

// What asking the links found, as a sentence. "0 asked: all answered" read as "the links
// are fine" on a page where not one link was looked at (usability review, 2026-12-06).
export function linksNowWords(links = {}, broken = 0) {
  const asked = Number(links.linksChecked) || 0, left = Number(links.linksLeftOut) || 0;
  const leftWords = left ? `${left} left out (${left === 1 ? 'it signs out, removes something or downloads a file' : 'they sign out, remove something or download a file'}, or there were too many)` : '';
  if (asked === 0) return left ? `No link was asked: ${leftWords}.` : 'No links to check on this page: it has none to other pages of this site.';
  return `${asked} ${asked === 1 ? 'link' : 'links'} asked${left ? `, ${leftWords}` : ''}: ${broken === 0 ? (asked === 1 ? 'it answered' : 'all answered') : `${broken} did not answer`}`;
}

export default function PageHealthPanel({ scan, onCheckLinks, onAdd, onClose }) {
  const [on, setOn] = useState({ errors: true, images: true, links: false, loadTime: false, shownTime: false });
  const [known, setKnown] = useState([]);                  // texts of errors accepted as known
  const [loadSecs, setLoadSecs] = useState('3');
  const [shownSecs, setShownSecs] = useState('2.5');
  const [failOnTime, setFailOnTime] = useState(false);

  const toggle = (k) => setOn(prev => ({ ...prev, [k]: !prev[k] }));
  const errors = groupErrors(scan.errors);
  const isKnown = (e) => isKnownError(e, known);
  const accept = (e) => { const text = knownTextFor(e.text); setKnown(prev => (isKnown(e) ? prev.filter(k => !isKnownError(e, [k])) : [...prev, text])); };
  const ms = (text) => { const n = Number(String(text).replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null; };

  const rules = [];
  if (on.errors) rules.push({ kind: 'errors', ...(known.length ? { known } : {}) });
  if (on.images) rules.push({ kind: 'images' });
  if (on.links) rules.push({ kind: 'links' });
  if (on.loadTime && ms(loadSecs)) rules.push({ kind: 'loadTime', maxMs: ms(loadSecs), ...(failOnTime ? { warnOnly: false } : {}) });
  if (on.shownTime && ms(shownSecs)) rules.push({ kind: 'shownTime', maxMs: ms(shownSecs), ...(failOnTime ? { warnOnly: false } : {}) });
  const facts = { errors: scan.errors, images: scan.images, times: scan.times, ...(scan.links || {}) };
  const live = (rule) => (rule.kind === 'links' && !scan.links ? null : evaluateHealthRule(rule, facts));
  const badge = (rule) => {
    const r = live(rule);
    if (!r) return null;
    const ok = r.passed && !r.warned;
    // No link was asked: "true now" would say the links are fine when none was looked at.
    if (rule.kind === 'links' && scan.links && !(Number(scan.links.linksChecked) > 0)) return <span style={{ fontSize: '10.5px', flexShrink: 0, color: chrome.muted }}>nothing to check</span>;
    return <span style={{ fontSize: '10.5px', flexShrink: 0, color: ok ? T.status.success.dark.fg : r.warned ? T.status.warning.dark.fg : T.status.danger.dark.fg }} title={r.actual}>{ok ? '✓ true now' : r.warned ? '! not now' : '✗ not now'}</span>;
  };
  const head = (k, label, rule) => (
    <div style={rowStyle}>
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', flex: 1, minWidth: 0 }}>
        <input type="checkbox" checked={on[k]} onChange={() => toggle(k)} style={checkboxStyle} />
        <span style={{ color: chrome.text }}>{label}</span>
      </label>
      {on[k] && rule && badge(rule)}
    </div>
  );
  const linkRule = { kind: 'links' };
  const brokenLinks = scan.links ? scan.links.links : [];

  return (
    <div data-qa-extension="true" style={panelStyle} role="dialog" aria-label="Page is healthy: choose what the test keeps checking about this page">
      <div style={headerStyle}>
        <span style={{ fontWeight: font.weight.semibold, fontSize: font.size.base, color: chrome.text, letterSpacing: '-0.01em' }}>Page is healthy…</span>
        <button type="button" onClick={onClose} title="Close without adding" aria-label="Close" style={chromeIconBtn()}><Icon name="close" /></button>
      </div>

      <div style={bodyStyle}>
        <div style={sectionTitleStyle}>What should stay true of this page?</div>

        {head('errors', 'No errors on the page', { kind: 'errors', known })}
        <div style={detailStyle}>
          {scan.heardLate && <div style={{ color: T.status.warning.dark.fg, marginBottom: '4px' }}>Recording started after this page had loaded, so errors it logged while loading were not heard. Reload the page to hear them; a run always hears them from the start.</div>}
          {errors.length === 0
            ? <span>{scan.heardLate ? 'None since recording started on this page.' : 'Its scripts have logged none since it loaded.'}</span>
            : errors.map(e => (
              <div key={e.text} style={findingStyle}>
                <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word', fontFamily: monoStack, fontSize: '10.5px', color: isKnown(e) ? chrome.subtle : chrome.text, textDecoration: isKnown(e) ? 'line-through' : 'none' }}>{e.text.length > 180 ? `${e.text.slice(0, 179)}…` : e.text}{e.count > 1 ? `  ×${e.count}` : ''}</span>
                <button type="button" onClick={() => accept(e)} title={isKnown(e) ? 'Count it as an error again' : 'A known one: the check sets it aside and still fails on any other'} style={miniButtonStyle}>{isKnown(e) ? 'Count it' : 'Known'}</button>
              </div>
            ))}
        </div>

        {head('images', 'Every image loaded', { kind: 'images' })}
        <div style={detailStyle}>
          {scan.images.length === 0 ? <span>All of them loaded.</span> : scan.images.slice(0, 6).map(i => <div key={i.src} style={{ ...findingStyle, fontFamily: monoStack, fontSize: '10.5px', color: chrome.text }}>{pathOf(i.src)}</div>)}
          {scan.images.length > 6 && <div>and {scan.images.length - 6} more</div>}
        </div>

        {head('links', 'No broken links', linkRule)}
        <div style={detailStyle}>
          <span>Asks the site for each link on this page that leads to another page of the same site (it does not open them). Links to other sites, and links that sign out, remove something or download a file, are left out.</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={onCheckLinks} disabled={scan.linksBusy} style={{ ...miniButtonStyle, opacity: scan.linksBusy ? 0.6 : 1 }}>{scan.linksBusy ? 'Asking…' : scan.links ? 'Ask again' : 'See how they answer now'}</button>
            {scan.links && <span data-testid="links-now" style={{ color: chrome.text }}>{linksNowWords(scan.links, brokenLinks.length)}</span>}
          </div>
          {brokenLinks.slice(0, 6).map(l => <div key={l.url} style={{ ...findingStyle, fontFamily: monoStack, fontSize: '10.5px', color: chrome.text }}>{pathOf(l.url)} ({l.status || l.reason || 'no answer'})</div>)}
        </div>

        {head('loadTime', 'Loads within…', ms(loadSecs) ? { kind: 'loadTime', maxMs: ms(loadSecs), warnOnly: !failOnTime } : null)}
        {on.loadTime && (
          <div style={{ ...detailStyle, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <input value={loadSecs} onChange={e => setLoadSecs(e.target.value)} aria-label="Seconds the page may take to load" style={{ ...smallInputStyle, width: '52px' }} />
            <span>seconds{scan.times.loadMs != null ? ` (it took ${seconds(scan.times.loadMs)} now)` : ''}</span>
          </div>
        )}
        {head('shownTime', 'The biggest thing on the page shows within…', ms(shownSecs) ? { kind: 'shownTime', maxMs: ms(shownSecs), warnOnly: !failOnTime } : null)}
        {on.shownTime && (
          <div style={{ ...detailStyle, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <input value={shownSecs} onChange={e => setShownSecs(e.target.value)} aria-label="Seconds until the main content is shown" style={{ ...smallInputStyle, width: '52px' }} />
            <span>seconds{scan.times.shownMs != null ? ` (it took ${seconds(scan.times.shownMs)} now)` : ''}</span>
          </div>
        )}
        {(on.loadTime || on.shownTime) && (
          <div style={{ ...detailStyle, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span>When it takes longer:</span>
            <select value={failOnTime ? 'fail' : 'warn'} onChange={e => setFailOnTime(e.target.value === 'fail')} aria-label="What a slow page does to the test" style={selectStyle}>
              <option value="warn">warn only</option>
              <option value="fail">fail the test</option>
            </select>
            <span style={{ color: chrome.subtle }}>A time depends on the computer and the network of each run.</span>
          </div>
        )}
      </div>

      <div style={footerStyle}>
        <span style={{ fontSize: font.size.sm, color: chrome.muted, ...tabular }}>{rules.length === 0 ? 'Tick what should be true' : rules.map(healthRuleWords).join(', ').slice(0, 44) + (rules.map(healthRuleWords).join(', ').length > 44 ? '…' : '')}</span>
        <span style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={onClose} style={secondaryButtonStyle}>Cancel</button>
          <button type="button" disabled={!rules.length} onClick={() => onAdd(rules)} style={{ ...primaryButtonStyle, opacity: rules.length ? 1 : 0.5 }}>Add check</button>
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
const rowStyle = { display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 0 3px', borderTop: `1px solid ${chrome.border}`, fontSize: font.size.sm };
const detailStyle = { padding: '0 0 8px 22px', fontSize: font.size.xs, color: chrome.muted, lineHeight: 1.45 };
const findingStyle = { display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '3px 0' };
const checkboxStyle = { width: '14px', height: '14px', minWidth: 0, margin: '2px 0 0', padding: 0, flex: '0 0 auto', accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'checkbox', cursor: 'pointer' };
const selectStyle = { width: 'auto', height: '24px', background: chrome.deep, color: T.neutral[200], border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.sm, fontSize: '11px', padding: '0 4px' };
const smallInputStyle = { height: '24px', boxSizing: 'border-box', background: chrome.deep, border: `1px solid ${chrome.borderStrong}`, color: T.neutral[200], padding: '0 6px', borderRadius: radius.sm, fontSize: '11px', outline: 'none', fontFamily: fontStack };
const miniButtonStyle = { ...chromeBtn(), height: '22px', padding: '0 8px', fontSize: '10.5px', color: chrome.text, border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03), flexShrink: 0 };
const footerStyle = { padding: '10px 12px', borderTop: `1px solid ${chrome.border}`, background: chrome.raised, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexShrink: 0 };
const primaryButtonStyle = { ...chromeBtn({ solid: true }), height: '30px', padding: '0 12px', fontWeight: font.weight.semibold, boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}` };
const secondaryButtonStyle = { ...chromeBtn(), height: '30px', padding: '0 12px', color: chrome.text, border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03) };
