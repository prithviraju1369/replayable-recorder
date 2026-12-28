import React, { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react';
import { SUBJECTS, subjectFor, subjectId, operatorsFor, previewCheck, isCompleteCheck, toSpecChecks, ruleHoldsNow, collectPaths, groupSelectedRequests, planChecksForGroup, globToRegex, EXPECTED_CALLS_OPS } from '../../services/networkChecks.js';
import { shortPath, urlToDefaultPattern, graphqlOperation, isGraphqlUrl } from '../../services/NetworkCapture.js';
import { groupByStep, groupTitle, sharedTrigger, requestCount, waitSecondsFor } from '../../services/networkSteps.js';
import { backgroundOf, hiddenLine, backgroundNote, backgroundLine, backgroundAnswer } from '../../services/networkBackground.js';

const DEFAULT_TIMEOUT_S = 10;
const DEFAULT_GRACE_S = 1.5;
const METHODS = ['', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
import JsonTree from './JsonTree.jsx';
import { T, alpha, chrome, fontStack, fontFeatures, monoStack, radius, font, darkSurface, chromeBtn, chromeIconBtn, darkBadge, eyebrow, tabular, transition, focusRing } from '../../design/ui.js';
import Icon from './Icons.jsx';
import { requestSentence, answerWords, callSubjectWords, callRuleWords, callWords, requestName } from '../../services/stepWords.js';

// A rule while it is being built: { id, field, op, value, path?, name?, warnOnly? }.
// Response-time rules warn instead of failing by default: they measure the network, not the product.
function makeCheck(patch = {}) {
  const check = { id: Math.random().toString(36).slice(2), field: 'status', op: 'equals', value: '', path: '', name: '', ...patch };
  if (check.field === 'duration' && check.warnOnly == null) check.warnOnly = true;
  return check;
}

// A message in a person's words, for the dialog's heading: "the page sends “orders”".
// Nothing about a server or a kind of request: those are under "More choices".
function plainCall(event = {}) {
  if (event.kind === 'websocket') return `the page ${event.direction === 'sent' ? 'sends' : 'gets'} a live message`;
  const name = requestName(event.url);
  const what = name === 'the page' ? 'something' : `“${name}”`;
  const verb = ({ GET: 'asks for', HEAD: 'asks for', POST: 'sends', PUT: 'saves', PATCH: 'changes', DELETE: 'deletes' })[String(event.kind === 'beacon' ? 'POST' : event.method || 'GET').toUpperCase()] || 'sends';
  return `the page ${verb} ${what}`;
}
// How long something took, in seconds a person reads: "0.3 seconds", "2 seconds".
function secondsWords(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return '';
  const v = n < 950 ? Math.max(0.1, Math.round(n / 100) / 10) : Math.round(n / 100) / 10;
  return `${v} ${v === 1 ? 'second' : 'seconds'}`;
}
// A rule as a sentence in the plain view: never a code, a "server" or a "label".
const TECHNICAL_FIELDS = new Set(['status', 'duration', 'responseHeader', 'requestHeader', 'url', 'method']);
function plainRuleWords(c = {}) {
  const v = Number(c.value);
  if (c.field === 'status' && c.op === 'lt' && v === 300) return 'It works';
  if (c.field === 'status' && c.op === 'equals') return v >= 200 && v < 300 ? 'It works' : `It ends the same way as now: “${answerWords(v).toLowerCase()}”`;
  if (c.field === 'duration' && c.op === 'lt' && v > 0) return `The answer comes within ${secondsWords(v)}`;
  if (c.field === 'responseHeader' && c.name === 'content-type' && /json/i.test(String(c.value))) return 'The answer is data';
  const w = callRuleWords(c).replace(/\bthe server\b/g, 'the site');
  return w.charAt(0).toUpperCase() + w.slice(1);
}

// Label for a request row: the path, plus the GraphQL operation when there is one.
function rowLabel(event) {
  const op = graphqlOperation(event);
  return op ? `${shortPath(event.url)} · ${op}` : shortPath(event.url);
}

// `acted`: the person has done something on the page in this recording. A page that has
// still sent nothing then is said to be one that sends nothing: "Nothing yet. Use the page
// as usual, for example press Place order" after pressing just that read as a broken recorder.
export default function NetworkPanel({ events, steps = {}, acted = false, onClose, onTrack, onClear }) {
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [modalRequests, setModalRequests] = useState(null); // array of events being configured
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState(new Set()); // 'POST' | 'Errors' | 'Unasserted'
  const [expandedId, setExpandedId] = useState(null);
  const [patternForm, setPatternForm] = useState(false); // "must not be called" typed as a pattern
  // Messages to other sites and well-known background traffic (counting visitors,
  // reporting errors, fonts) are hidden until asked for: services/networkBackground.js.
  const [showBackground, setShowBackground] = useState(false);
  const pageNow = typeof location !== 'undefined' ? location.href : '';
  const backgrounds = useMemo(() => { const m = new Map(); for (const e of events) { const bg = backgroundOf(e, pageNow); if (bg) m.set(e.id, bg); } return m; }, [events, pageNow]);

  const matching = useMemo(() => {
    return events.filter(e => {
      if (searchQuery && !(e.url.toLowerCase().includes(searchQuery.toLowerCase()) || requestName(e.url).includes(searchQuery.toLowerCase()) || (graphqlOperation(e) || '').toLowerCase().includes(searchQuery.toLowerCase()))) return false;
      if (activeFilters.has('POST') && e.method !== 'POST') return false;
      if (activeFilters.has('Errors') && !(e.status >= 400 || e.error != null)) return false;
      if (activeFilters.has('Unasserted') && e.tracked !== false) return false;
      return true;
    });
  }, [events, searchQuery, activeFilters]);
  // What a test already checks stays in view whatever it is.
  const hiddenCount = useMemo(() => matching.filter(e => backgrounds.has(e.id) && !e.tracked).length, [matching, backgrounds]);
  const filtered = useMemo(() => (showBackground ? matching : matching.filter(e => !backgrounds.has(e.id) || e.tracked)), [matching, backgrounds, showBackground]);

  // One group per step that caused requests (checks, waits and arrivals fold into the
  // interaction before them, the way replay scopes a check): services/networkSteps.js.
  const grouped = useMemo(() => groupByStep(filtered, steps), [filtered, steps]);

  // The newest step is at the bottom, and that is what a person opens the panel for: open
  // there, and keep following new requests while the list is scrolled to the bottom (like
  // a browser's own network panel). Scrolled up to read an earlier step, the list stays
  // put; a late response joining an earlier group does not move what is in view (the
  // browser's scroll anchoring keeps the rows on screen where they were).
  const listRef = useRef(null);
  const atBottom = useRef(true);
  const onListScroll = () => {
    const el = listRef.current;
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [grouped]);
  useEffect(() => { atBottom.current = true; }, [searchQuery, activeFilters]);

  const toggleFilter = (chip) => {
    setActiveFilters(prev => {
      const next = new Set(prev);
      next.has(chip) ? next.delete(chip) : next.add(chip);
      return next;
    });
  };

  const toggle = (id) => {
    const next = new Set(selectedIds);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelectedIds(next);
  };

  const openConfigure = () => {
    const chosen = filtered.filter(e => selectedIds.has(e.id));
    if (chosen.length > 0) setModalRequests(chosen);
  };

  const closeModal = () => setModalRequests(null);

  // One check per endpoint: repeated calls to the same URL are one check anchored at the
  // first of them (the occurrence picker then chooses which call it targets), and every
  // selected request is marked as checked.
  // The edited URL pattern and the call count describe one endpoint: when the selection
  // spans several endpoints each group falls back to its own default pattern.
  const handleAddAll = (config) => {
    const groups = groupSelectedRequests(modalRequests);
    const single = groups.length === 1;
    for (const group of groups) {
      const plans = planChecksForGroup(group, config.occurrence);
      // A check on background traffic is marked as such: it may not happen on another computer.
      plans.forEach((plan, i) => onTrack(plan.anchor, { ...config, background: backgrounds.get(plan.anchor.id) || null, urlPattern: single ? config.urlPattern : undefined, expectedCalls: single ? config.expectedCalls : undefined, occurrence: plan.occurrence, coveredIds: i === 0 ? group.requests.map(r => r.id) : [plan.anchor.id] }));
    }
    setSelectedIds(new Set());
    setModalRequests(null);
    // The check is added: the list goes too and the person is back on their page ("Close"
    // had to be found afterwards: independent review, 2026-12-18).
    onClose();
  };

  return (
    <div style={panelStyle}>
      <div style={headerStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontWeight: font.weight.semibold, fontSize: font.size.base, color: chrome.text, letterSpacing: '-0.01em' }}>What the page sent or received</span>
          <span data-testid="lines-count" style={darkBadge('neutral')} title="How many lines the list shows now">{filtered.length} {filtered.length === 1 ? 'line' : 'lines'}</span>
        </div>
        <div style={{ display: 'flex', gap: '2px' }}>
          <IconButton onClick={onClose} title="Close" word="Close"><Icon name="close" /></IconButton>
        </div>
      </div>
      <div style={{ padding: '8px 14px 0', fontSize: font.size.xs, color: chrome.muted, lineHeight: 1.45 }}>Each line is something the page sent or asked for, under the thing you did that caused it. Tick the one your test should check. Click a line to see what it said.</div>
      {/* Every button says what it does in words (they were three icons). */}
      <div style={{ display: 'flex', gap: '6px', padding: '8px 12px 0', flexWrap: 'wrap' }}>
        <IconButton onClick={() => setPatternForm(v => !v)} active={patternForm} title="Say that something must never be sent, even if it is not in this list" word="Must never be sent…"><Icon name="ban" size={12} /></IconButton>
        <IconButton onClick={onClear} title="Clear the list" word="Clear the list"><Icon name="trash" size={12} /></IconButton>
      </div>
      {patternForm && <NotCalledPatternForm onCancel={() => setPatternForm(false)} onSubmit={(cfg) => { onTrack(null, cfg); setPatternForm(false); onClose(); }} />}
      <div style={searchRowStyle}>
        <div style={{ position: 'relative', flex: 1 }}>
          <span aria-hidden="true" style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)', color: chrome.subtle, pointerEvents: 'none', display: 'flex' }}><Icon name="search" size={13} /></span>
          <input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search, for example: orders"
            aria-label="Search the list"
            onFocus={focusOn} onBlur={focusOff}
            style={searchInputStyle}
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              style={{ ...chromeIconBtn({ size: 22 }), position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)' }}
            ><Icon name="close" size={11} /></button>
          )}
        </div>
      </div>
      <div style={chipRowStyle}>
        <FilterChip active={activeFilters.size === 0} onClick={() => setActiveFilters(new Set())}>All</FilterChip>
        <FilterChip active={activeFilters.has('POST')} onClick={() => toggleFilter('POST')}>Sent by the page</FilterChip>
        <FilterChip active={activeFilters.has('Errors')} onClick={() => toggleFilter('Errors')}>Went wrong</FilterChip>
        <FilterChip active={activeFilters.has('Unasserted')} onClick={() => toggleFilter('Unasserted')}>Not checked yet</FilterChip>
      </div>

      {(hiddenCount > 0 || showBackground) && (
        <div data-testid="background-hidden" role="status" style={{ display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap', padding: '7px 14px', borderBottom: `1px solid ${chrome.border}`, fontSize: font.size.xs, color: chrome.muted, lineHeight: 1.45, fontFamily: fontStack, flexShrink: 0 }}>
          {showBackground
            ? <><span>Showing background messages to other sites too ({hiddenCount}). They are marked “background”.</span><button type="button" onClick={() => setShowBackground(false)} style={textLinkStyle}>Hide them</button></>
            : <><span>{hiddenLine(hiddenCount)}</span><button type="button" onClick={() => setShowBackground(true)} title="Counting visitors, advertising, error reporting, fonts: things a page does in the background, usually not what a test is about" style={textLinkStyle}>Show them</button></>}
        </div>
      )}
      <div style={listStyle} ref={listRef} onScroll={onListScroll}>
        {grouped.length === 0 && (
          <div style={{ textAlign: 'left', padding: '12px 14px 14px', fontFamily: fontStack }}>
            <div style={{ color: chrome.text, fontSize: font.size.md, fontWeight: font.weight.medium, marginBottom: '4px' }}>{matching.length && hiddenCount === matching.length ? (acted ? 'Nothing was sent by this site' : 'Nothing from this site yet') : events.length ? 'Nothing matches' : acted ? 'Nothing was sent' : 'Nothing yet'}</div>
            <div style={{ color: chrome.muted, fontSize: font.size.sm, lineHeight: 1.5 }}>{matching.length && hiddenCount === matching.length ? (acted ? 'This page has sent nothing to its server that the recorder can see. Many simple pages do not. If it does later, it appears here.' : 'This site itself has sent nothing yet. Use the page as usual, for example press Save or Place order.') : events.length ? 'Change the search or the filters to see more.' : acted ? 'This page has sent nothing to its server that the recorder can see. Many simple pages do not. If it does later, it appears here.' : 'Use the page as usual, for example press Save or Place order. What the page sends appears here.'}</div>
          </div>
        )}
        {grouped.map((group) => (
          <div key={group.step}>
            <div style={groupHeaderStyle} role="heading" aria-level={3} title={`What happened behind the page after this step${group.pages.length ? ` · ${group.pages.join(', ')}` : ''}`}>
              <span style={groupTitleStyle}>{groupTitle(group)}</span>
              {group.pages.length > 0 && <span style={groupPageStyle}>{group.pages[0]}{group.pages.length > 1 ? ` +${group.pages.length - 1}` : ''}</span>}
              <span style={groupCountStyle}>{requestCount(group.items.length)}</span>
            </div>
            {group.items.map(evt => (
              <NetworkRow
                key={evt.id}
                event={evt}
                background={backgrounds.get(evt.id) || null}
                selected={selectedIds.has(evt.id)}
                onToggle={() => toggle(evt.id)}
                expanded={expandedId === evt.id}
                onExpand={() => setExpandedId(expandedId === evt.id ? null : evt.id)}
              />
            ))}
          </div>
        ))}
      </div>

      {selectedIds.size > 0 && (
        <div style={actionBarStyle}>
          <span style={{ fontSize: font.size.sm, color: chrome.muted, fontFamily: fontStack, ...tabular }}>
            <span style={{ color: chrome.text, fontWeight: font.weight.semibold }}>{selectedIds.size}</span> selected
          </span>
          <button style={primaryButtonStyle} onClick={openConfigure}>
            Check {selectedIds.size === 1 ? 'this' : 'these'} →
          </button>
        </div>
      )}

      {modalRequests && (
        <ConfigureModal
          requests={modalRequests}
          background={backgrounds.get(modalRequests[0]?.id) || null}
          trigger={sharedTrigger(modalRequests, steps)}
          onCancel={closeModal}
          onSubmit={handleAddAll}
        />
      )}
    </div>
  );
}

function NetworkRow({ event, background = null, selected, onToggle, expanded, onExpand }) {
  const [hover, setHover] = useState(false);
  const isTracked = event.tracked;
  const statusColor =
    event.status === 0 ? chrome.subtle
    : event.status < 300 ? T.status.success.dark.fg
    : event.status < 400 ? T.status.warning.dark.fg
    : T.status.danger.dark.fg;

  return (
    <div style={{ borderBottom: `1px solid ${chrome.border}` }}>
      <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{
        display: 'flex', alignItems: 'center', gap: '10px',
        padding: '0 12px', minHeight: '32px',
        background: selected ? chrome.accentSoft : expanded ? chrome.raised : hover ? chrome.hover : 'transparent',
        opacity: isTracked && !selected ? 0.6 : 1,
        cursor: 'pointer', transition: transition('background-color'),
      }}>
        <div
          role="checkbox"
          aria-checked={selected}
          title={isTracked ? 'Your test already checks this; tick to add another check' : 'Tick to check this'}
          onClick={e => { e.stopPropagation(); onToggle(); }}
          tabIndex={0}
          onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onToggle(); } }}
          style={{
            flexShrink: 0,
            width: '14px', height: '14px',
            border: selected ? `1px solid ${chrome.accent}` : `1px solid ${alpha(T.neutral[0], 0.28)}`,
            borderRadius: '4px',
            background: selected ? chrome.accent : 'transparent',
            color: T.neutral[0],
            cursor: 'pointer',
            opacity: isTracked && !selected ? 0.5 : 1,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxSizing: 'border-box', transition: transition(),
          }}
        >
          {selected && <Icon name="check" size={10} style={{ strokeWidth: 2.4 }} />}
        </div>
        <div onClick={onExpand} style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0 }}>
          <span style={{ fontSize: font.size.sm, fontFamily: fontStack, color: chrome.text, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${event.method || ''} ${event.url}`}>
            {background ? backgroundLine(event, background) : event.kind === 'websocket' ? `${event.direction === 'sent' ? 'Sent' : 'Received'} a live message` : requestSentence(event.kind === 'beacon' ? 'POST' : event.method, event.url)}{!background && graphqlOperation(event) ? ` · ${graphqlOperation(event)}` : ''}
          </span>
          <span style={{ fontSize: font.size.xs, fontFamily: fontStack, fontWeight: font.weight.medium, color: event.status ? statusColor : chrome.subtle, flexShrink: 0 }} title={event.status ? `Code ${event.status}` : ''}>{event.kind === 'websocket' || (event.kind === 'beacon' && !event.error) ? 'Sent' : background ? backgroundAnswer(event.status, answerWords(event.status)) : answerWords(event.status)}</span>
          {background && <span style={{ fontSize: '10px', color: chrome.subtle, border: `1px solid ${chrome.border}`, borderRadius: radius.pill, padding: '0 6px', flexShrink: 0, fontFamily: fontStack }} title={backgroundNote(background)}>background</span>}
          {isTracked && <span style={{ color: T.status.success.dark.fg, flexShrink: 0, display: 'flex' }} title="Your test checks this" aria-label="Checked"><Icon name="check" size={12} /></span>}
          <span aria-hidden="true" style={{ color: chrome.subtle, flexShrink: 0, display: 'flex', transform: expanded ? 'rotate(90deg)' : 'none', transition: transition('transform') }}><Icon name="chevronRight" size={12} /></span>
        </div>
      </div>
      {expanded && <RowDetail event={event} />}
    </div>
  );
}

function RowDetail({ event }) {
  const [tab, setTab] = useState('response');
  return (
    <div style={{ background: chrome.deep, borderTop: `1px solid ${chrome.border}`, padding: '10px 12px 12px' }}>
      <div style={{ marginBottom: '10px' }}>
        <Segmented value={tab} onChange={setTab} options={['response', 'request']} />
      </div>
      {tab === 'response' && <BodyView body={event.responseBody} truncated={event.responseBodyTruncated} streaming={event.responseBodyStreaming} label="Response body" field="responseBody" readOnly />}
      {tab === 'request' && (
        <div>
          <div style={{ fontSize: '10.5px', color: chrome.muted, marginBottom: '6px', wordBreak: 'break-all' }} title={`${event.method || ''} ${event.url}`}>Sent to {event.url}</div>
          <BodyView body={event.requestBody} truncated={event.requestBodyTruncated} label="Request body" field="requestBody" readOnly />
        </div>
      )}
      {tab === 'headers' && <HeadersView req={event.requestHeaders} res={event.responseHeaders} />}
    </div>
  );
}

function BodyView({ body, label, field, onAddCheck, readOnly, truncated = false, streaming = false }) {
  const [showFull, setShowFull] = useState(false);
  if (!body) return <div style={{ color: chrome.subtle, fontSize: font.size.xs, fontFamily: fontStack }}>{streaming ? 'The answer arrives bit by bit, so it cannot be shown here.' : field === 'requestBody' ? 'Nothing was sent along.' : 'The answer was empty.'}</div>;

  let parsed = null;
  if (typeof body === 'string') {
    try { parsed = JSON.parse(body); } catch {}
  }

  return (
    <div>
      {truncated && (
        <div style={{ background: alpha(T.status.warning.solid, 0.14), color: T.status.warning.dark.fg, border: `1px solid ${alpha(T.status.warning.solid, 0.3)}`, fontSize: '10.5px', padding: '5px 8px', borderRadius: radius.sm, marginBottom: '6px', fontFamily: fontStack, lineHeight: 1.45 }}>
          This is long, so only its beginning is shown. Single values in it cannot be checked here; check a text in it instead
        </div>
      )}
      {parsed !== null ? (
        <div style={{ maxHeight: '220px', overflowY: 'auto' }}>
          <JsonTree data={parsed} field={field || 'responseBody'} onAddCheck={readOnly ? null : onAddCheck} readOnly={!!readOnly} />
        </div>
      ) : (
        <>
          <pre style={{ color: T.neutral[300], fontSize: '11px', lineHeight: 1.55, margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: showFull ? '300px' : '120px', overflowY: 'auto', fontFamily: monoStack }}>
            {showFull ? body : body.slice(0, 300)}{!showFull && body.length > 300 ? '…' : ''}
          </pre>
          {body.length > 300 && !showFull && (
            <button onClick={() => setShowFull(true)} style={{ fontSize: font.size.xs, fontWeight: font.weight.medium, color: chrome.accentText, background: 'none', border: 'none', cursor: 'pointer', padding: '4px 0', fontFamily: fontStack }}>Show more</button>
          )}
        </>
      )}
    </div>
  );
}

function HeadersView({ req, res, onAdd = null }) {
  const renderSection = (headers, sectionLabel, field) => (
    <div style={{ marginBottom: '8px' }}>
      <div style={{ ...sectionLabelStyle, marginBottom: '4px' }}>{sectionLabel}</div>
      {Object.keys(headers || {}).length === 0
        ? <div style={{ color: chrome.subtle, fontSize: font.size.xs, fontFamily: fontStack }}>None</div>
        : Object.entries(headers || {}).map(([k, v]) => (
          <ClickableRow key={k} name={k} value={v} onAdd={onAdd ? () => onAdd(field, k, v) : null} />
        ))
      }
    </div>
  );
  return (
    <div>
      {renderSection(req, 'Labels the page sent (headers)', 'requestHeader')}
      {renderSection(res, 'Labels on the answer (headers)', 'responseHeader')}
    </div>
  );
}

// `trigger` is the step the selected requests were sent after ({ step, title }), or null
// when the selection spans several steps (services/networkSteps.js `sharedTrigger`).
function ConfigureModal({ requests, background = null, trigger = null, onCancel, onSubmit }) {
  const primaryReq = requests[0];

  const gqlOperation = graphqlOperation(primaryReq);
  const initChecks = () => {
    const c = [];
    // Every GraphQL operation shares one URL: the operation name is what makes this check
    // about this call and not any other. It comes first and is kept when rules are cleared.
    if (gqlOperation) c.push(makeCheck({ field: 'requestBody', path: '$.operationName', withPath: true, op: 'equals', value: gqlOperation }));
    // Beacons have no readable response and WebSocket frames no status of their own:
    // start those from the body instead of a status rule.
    if (primaryReq?.kind === 'beacon' && primaryReq.requestBody) c.push(makeCheck({ field: 'requestBody', withPath: false, op: 'contains', value: String(primaryReq.requestBody).slice(0, 60) }));
    else if (primaryReq?.kind === 'websocket') c.push(makeCheck({ field: primaryReq.direction === 'sent' ? 'requestBody' : 'responseBody', withPath: false, op: 'contains', value: String(primaryReq.direction === 'sent' ? primaryReq.requestBody : primaryReq.responseBody || '').slice(0, 60) }));
    else if (primaryReq?.status) c.push(makeCheck({ field: 'status', op: 'equals', value: String(primaryReq.status) }));
    return c;
  };

  const [checks, setChecks] = useState(initChecks);
  const [previewTab, setPreviewTab] = useState('response');
  const [occurrence, setOccurrence] = useState(null); // null = Any (first passing)
  const [notCalled, setNotCalled] = useState(false);  // the request must NOT happen during the test
  // The URL pattern the check matches on replay. Editable: ids are wildcarded automatically,
  // but slugs, user names or dates in a path are not, and GraphQL needs no path change at all.
  // A message to another site keeps that site in its pattern: it is what tells it apart.
  const withHost = !!(background && background.other);
  const [urlPattern, setUrlPattern] = useState(() => urlToDefaultPattern(primaryReq?.url || '', { withHost }));
  const patternMatchesAll = useMemo(() => { try { const re = globToRegex(urlPattern); return requests.every(r => re.test(r.url)); } catch { return false; } }, [urlPattern, requests]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [timeoutS, setTimeoutS] = useState('');     // '' = runner default (10 s), or longer for a request that came late
  const lateS = useMemo(() => waitSecondsFor(requests), [requests]);
  const [graceS, setGraceS] = useState('');         // '' = runner default (1.5 s)
  const [countOn, setCountOn] = useState(false);    // expectedCalls: how many times the step must call this
  const [countOp, setCountOp] = useState('equals');
  const [countValue, setCountValue] = useState(String(requests.length));

  const normUrl = u => { try { const p = new URL(u); return p.origin + p.pathname; } catch { return u; } };
  const showOccurrencePicker = requests.length >= 2 &&
    new Set(requests.map(r => normUrl(r.url) + '|' + r.method)).size === 1;
  const occurrenceCount = requests.length;

  const previewIdx = occurrence != null && occurrence > 0
    ? Math.min(occurrence - 1, requests.length - 1)
    : occurrence === -1 ? requests.length - 1 : 0;
  const previewEvent = requests[previewIdx] || primaryReq;

  // "Something else…" starts on a value in the answer: what a person can point at. The
  // technical things (a result code, a label) are listed once "More choices" is open.
  const addCheck = (patch = null) => setChecks(prev => [...prev, makeCheck(patch || (showAdvanced ? {} : { field: 'responseBody', withPath: true, op: 'equals' }))]);
  const removeCheck = (id) => setChecks(prev => prev.filter(c => c.id !== id));
  const updateCheck = (id, patch) => setChecks(prev => prev.map(c => c.id === id ? { ...c, ...patch } : c));

  // Clicking a value in the preview writes the rule for it; clicking it again updates it.
  const upsert = (match, patch) => setChecks(prev => {
    const existing = prev.find(match);
    return existing ? prev.map(c => c === existing ? { ...c, ...patch } : c) : [...prev, makeCheck(patch)];
  });
  const onAddCheckFromTree = (field, path, value, kind) => {
    if (kind === 'array') return upsert(c => c.field === field && c.path === path, { field, path, withPath: true, op: 'lengthEquals', value: String(value) });
    if (kind === 'object') return upsert(c => c.field === field && c.path === path, { field, path, withPath: true, op: 'exists', value: '' });
    upsert(c => c.field === field && c.path === path, { field, path, withPath: true, op: 'equals', value: value == null ? 'null' : String(value) });
  };
  const onAddStatus = () => upsert(c => c.field === 'status', { field: 'status', op: 'equals', value: String(previewEvent?.status ?? '') });
  const onAddDuration = () => upsert(c => c.field === 'duration', { field: 'duration', op: 'lt', value: String(Math.max(100, Math.ceil(((previewEvent?.duration ?? 0) * 2) / 100) * 100)), warnOnly: true });
  const onAddMethod = () => upsert(c => c.field === 'method', { field: 'method', op: 'equals', value: previewEvent?.method || 'GET' });
  const onAddHeaderCheck = (field, name, value) => upsert(c => c.field === field && c.name === name, { field, name, op: 'equals', value: String(value ?? '') });
  const onAddQueryCheck = (name, value) => upsert(c => c.field === 'query' && c.name === name, { field: 'query', name, op: 'equals', value });

  const queryParams = (() => { try { return [...new URL(previewEvent?.url || '', 'http://x').searchParams.entries()]; } catch { return []; } })();
  const responsePaths = useMemo(() => { try { return collectPaths(JSON.parse(previewEvent?.responseBody)); } catch { return []; } }, [previewEvent]);
  const requestPaths = useMemo(() => { try { return collectPaths(JSON.parse(previewEvent?.requestBody)); } catch { return []; } }, [previewEvent]);

  const complete = checks.filter(isCompleteCheck);
  const pattern = urlPattern.trim() || urlToDefaultPattern(primaryReq?.url || '', { withHost });
  const seconds = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : undefined; };
  const submit = () => {
    if (notCalled) { onSubmit({ notCalled: true, occurrence: null, urlPattern: pattern, graceMs: seconds(graceS) }); return; }
    const clean = toSpecChecks(complete);
    const n = parseInt(countValue, 10);
    // Said in the note after adding, as the other cards say it: a rule that is not true for
    // the message as it was recorded.
    const notNow = complete.some(c => !c.warnOnly && ruleHoldsNow(c, previewEvent) === false);
    onSubmit({ checks: clean, notNow, occurrence, urlPattern: pattern, timeoutMs: seconds(timeoutS) ?? (lateS ? lateS * 1000 : undefined), expectedCalls: countOn && Number.isFinite(n) && n >= 0 ? { op: countOp, value: n } : undefined });
  };

  const endedNow = Number(previewEvent?.status) || 0;
  const hasStatus = checks.some(c => c.field === 'status');
  const quick = [
    // It worked: "It works". It did not: "It ends the same way as now" (a page that must be refused).
    endedNow >= 300 && !hasStatus && { label: `It ends the same way as now: “${answerWords(endedNow).toLowerCase()}”`, patch: { field: 'status', op: 'equals', value: String(endedNow) } },
    !hasStatus && { label: 'It works', patch: { field: 'status', op: 'lt', value: '300' } },
    { label: 'The answer comes within 1 second', patch: { field: 'duration', op: 'lt', value: '1000', warnOnly: true } },
    showAdvanced && { label: 'The answer is data (JSON)', patch: { field: 'responseHeader', name: 'content-type', op: 'contains', value: 'application/json' } },
    { label: 'The answer is not empty', patch: { field: 'responseBody', withPath: false, op: 'isNotEmpty', value: '' } },
    { label: 'The answer does not say “error”', patch: { field: 'responseBody', withPath: false, op: 'notContains', value: 'error' } },
  ].filter(Boolean);

  return (
    <div style={modalOverlayStyle}>
      <div style={wideModalStyle}>
        <div style={{ fontSize: font.size.lg, fontWeight: font.weight.semibold, color: chrome.text, marginBottom: '12px', letterSpacing: '-0.015em', lineHeight: 1.35, wordBreak: 'break-word' }}>
          What should be true when {plainCall(primaryReq)}{gqlOperation ? ` (${gqlOperation})` : ''}?
        </div>
        {background && <div data-testid="background-note" role="note" style={{ padding: '7px 10px', marginBottom: '10px', borderRadius: radius.md, background: alpha(T.status.warning.solid, 0.12), border: `1px solid ${alpha(T.status.warning.solid, 0.35)}`, color: T.status.warning.dark.fg, fontSize: font.size.xs, lineHeight: 1.45 }}>{backgroundNote(background)}</div>}
        {(showAdvanced || !patternMatchesAll) && <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
          <span style={{ fontSize: font.size.xs, fontWeight: font.weight.medium, color: chrome.muted, flexShrink: 0 }} title="Which messages the test treats as this one. * stands for anything; numbers that change were replaced by * already">Address (* = anything)</span>
          <input value={urlPattern} onChange={e => setUrlPattern(e.target.value)} style={{ ...inlineInputStyle, margin: 0, flex: 1 }} placeholder={urlToDefaultPattern(primaryReq?.url || '', { withHost })} />
          <span style={{ fontSize: font.size.xs, fontWeight: font.weight.medium, color: patternMatchesAll ? T.status.success.dark.fg : T.status.danger.dark.fg, flexShrink: 0 }}>{patternMatchesAll ? '✓ fits' : '✗ does not fit what was recorded'}</span>
        </div>}
        <div style={{ fontSize: font.size.sm, color: chrome.muted, marginBottom: '12px', lineHeight: 1.5 }}>
          Every time the test runs, it waits for this and checks the lines on the left. To check a value from the answer, click it on the right.
        </div>
        {!notCalled && (
          <div style={{ fontSize: font.size.sm, color: chrome.muted, marginBottom: '10px', lineHeight: 1.5 }} title="When the test runs, this check looks only at what the page sends from this step on">
            {trigger
              ? <>Checked after: <span style={{ color: chrome.text, fontWeight: font.weight.semibold }}>{trigger.title}</span></>
              : 'Each check runs after the step that caused it.'}
          </div>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: font.size.sm, color: notCalled ? T.status.warning.dark.fg : chrome.text, marginBottom: '10px', cursor: 'pointer' }}>
          <input type="checkbox" checked={notCalled} onChange={e => setNotCalled(e.target.checked)} style={checkboxStyle} />
          <span>This must <strong>never</strong> happen here (the test fails if it does)</span>
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '14px', opacity: notCalled ? 0.4 : 1, pointerEvents: notCalled ? 'none' : 'auto' }}>
          {quick.filter(q => !checks.some(c => c.field === q.patch.field && c.op === q.patch.op && String(c.value) === String(q.patch.value))).map(q => (
            <button key={q.label} onClick={() => addCheck(q.patch)} style={{ ...secondaryButtonStyle, height: '24px', padding: '0 9px', fontSize: font.size.xs, borderRadius: radius.pill }}>+ {q.label}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: '16px' }}>
          {/* LEFT: rules */}
          <div style={{ flex: '0 0 55%', display: 'flex', flexDirection: 'column', gap: '6px', overflowY: 'auto', maxHeight: '420px', opacity: notCalled ? 0.4 : 1, pointerEvents: notCalled ? 'none' : 'auto' }}>
            {checks.length === 0 && (
              <div style={{ color: chrome.muted, fontSize: font.size.sm, padding: '16px', border: `1px dashed ${chrome.borderStrong}`, borderRadius: radius.md, textAlign: 'center', lineHeight: 1.5 }}>
                Nothing to check yet. Press one of the buttons above, or click a value on the right.
              </div>
            )}
            {checks.map(check => (
              <CheckCard
                key={check.id}
                check={check}
                event={previewEvent}
                paths={check.field === 'requestBody' ? requestPaths : responsePaths}
                onChange={patch => updateCheck(check.id, patch)}
                technical={showAdvanced}
                onRemove={() => removeCheck(check.id)}
              />
            ))}
            <button onClick={() => addCheck()} title="Check one value of the answer, or of what the page sent" style={{ ...secondaryButtonStyle, flexShrink: 0, alignSelf: 'flex-start', marginTop: '2px' }}>+ Something else…</button>

            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: font.size.sm, color: chrome.text, marginTop: '6px', flexShrink: 0, cursor: 'pointer' }} title="The test fails when this happens a different number of times, for example an order sent twice">
              <input type="checkbox" checked={countOn} onChange={e => setCountOn(e.target.checked)} style={checkboxStyle} />
              <span>How many times it happens</span>
              {countOn && (
                <>
                  <select value={countOp} onChange={e => setCountOp(e.target.value)} style={{ ...selectStyle, flex: '0 0 auto' }}>
                    {EXPECTED_CALLS_OPS.map(o => <option key={o.op} value={o.op}>{o.label}</option>)}
                  </select>
                  <input type="number" min="0" step="1" value={countValue} onChange={e => setCountValue(e.target.value)} style={{ ...inlineInputStyle, margin: 0, width: '56px' }} />
                </>
              )}
            </label>

            {showOccurrencePicker && (
              <div style={{ marginTop: '8px', padding: '12px', background: chrome.raised, borderRadius: radius.md, border: `1px solid ${chrome.border}` }}>
                <div style={{ fontSize: font.size.sm, color: chrome.muted, marginBottom: '4px' }}>
                  This happened {occurrenceCount} times while you recorded.
                </div>
                <div style={{ fontSize: font.size.sm, color: chrome.text, marginBottom: '8px' }}>
                  Which one should the test check?
                </div>
                <select
                  value={occurrence === null ? '' : String(occurrence)}
                  onChange={e => setOccurrence(e.target.value === '' ? null : Number(e.target.value))}
                  style={{ ...selectStyle, width: '100%' }}
                >
                  <option value="">Any of them</option>
                  {Array.from({ length: occurrenceCount }, (_, i) => {
                    const n = i + 1;
                    const label = n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
                    return <option key={n} value={n}>{label}</option>;
                  })}
                  <option value="-1">Last</option>
                </select>
              </div>
            )}
          </div>

          {/* RIGHT: captured request preview */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflowY: 'auto', maxHeight: '420px', background: chrome.deep, border: `1px solid ${chrome.border}`, borderRadius: radius.md, padding: '10px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px', flexShrink: 0, alignItems: 'center' }}>
              <Segmented value={previewTab} onChange={setPreviewTab} options={showAdvanced ? ['response', 'request', 'headers'] : ['response', 'request']} />
              <span style={{ marginLeft: 'auto', fontSize: font.size.xs, color: chrome.muted, fontFamily: fontStack, whiteSpace: 'nowrap', ...tabular }} title={previewEvent?.status ? `Code ${previewEvent.status}${previewEvent?.duration != null ? `, ${previewEvent.duration} ms` : ''}` : ''}>
                {answerWords(previewEvent?.status)}{previewEvent?.duration != null ? ` · ${secondsWords(previewEvent.duration)}` : ''}
              </span>
            </div>
            {previewTab === 'response' && (
              <div>
                <div style={{ marginBottom: '8px' }}>
                  <ClickableRow name="how it ended" value={`${answerWords(previewEvent?.status)}${showAdvanced && previewEvent?.status ? ` (code ${previewEvent.status})` : ''}`} onAdd={onAddStatus} />
                  {previewEvent?.duration != null && <ClickableRow name="time it took" value={showAdvanced ? `${previewEvent.duration} ms` : secondsWords(previewEvent.duration)} onAdd={onAddDuration} />}
                </div>
                <div style={{ ...sectionLabelStyle, marginBottom: '4px' }}>The answer</div>
                <BodyView body={previewEvent?.responseBody} label="Response body" field="responseBody" onAddCheck={onAddCheckFromTree} />
              </div>
            )}
            {previewTab === 'request' && (
              <div>
                {showAdvanced && <div style={{ marginBottom: '8px' }}>
                  <ClickableRow name="kind" value={previewEvent?.method || ''} onAdd={onAddMethod} />
                  <ClickableRow name="address" value={previewEvent?.url || ''} onAdd={() => upsert(c => c.field === 'url', { field: 'url', op: 'contains', value: (() => { try { return new URL(previewEvent.url).pathname; } catch { return previewEvent?.url || ''; } })() })} />
                </div>}
                {queryParams.length > 0 && (
                  <div style={{ marginBottom: '8px' }}>
                    <div style={{ ...sectionLabelStyle, marginBottom: '4px' }}>Values in the address</div>
                    {queryParams.map(([k, v]) => (
                      <ClickableRow key={k} name={k} value={v} onAdd={() => onAddQueryCheck(k, v)} />
                    ))}
                  </div>
                )}
                <div style={{ ...sectionLabelStyle, marginBottom: '4px' }}>What the page sent</div>
                <BodyView body={previewEvent?.requestBody} label="Request body" field="requestBody" onAddCheck={onAddCheckFromTree} />
              </div>
            )}
            {previewTab === 'headers' && (
              <HeadersView req={previewEvent?.requestHeaders} res={previewEvent?.responseHeaders} onAdd={onAddHeaderCheck} />
            )}
          </div>
        </div>

        <div style={{ marginTop: '10px' }}>
          <button onClick={() => setShowAdvanced(v => !v)} aria-expanded={showAdvanced} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'none', border: 'none', color: chrome.muted, cursor: 'pointer', fontSize: font.size.xs, fontWeight: font.weight.medium, padding: 0, fontFamily: fontStack }}><Icon name="chevronRight" size={11} style={{ transform: showAdvanced ? 'rotate(90deg)' : 'none', transition: transition('transform') }} /> More choices</button>
          {showAdvanced && (
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', marginTop: '6px', fontSize: font.size.xs, color: chrome.muted }}>
              <span style={{ flex: '1 0 100%' }}>For technical people: the address it is recognised by (above), result codes, labels (headers) and the kind of request are offered here.</span>
              {notCalled ? (
                <label style={{ display: 'flex', gap: '4px', alignItems: 'center' }} title="How long the test watches before it is sure this did not happen">
                  Wait <input type="number" min="0" step="0.5" value={graceS} placeholder={String(DEFAULT_GRACE_S)} onChange={e => setGraceS(e.target.value)} style={{ ...inlineInputStyle, margin: 0, width: '56px' }} /> seconds to be sure it does not happen
                </label>
              ) : (
                <label style={{ display: 'flex', gap: '4px', alignItems: 'center' }} title="How long the test waits before it fails">
                  Wait up to <input type="number" min="1" step="1" value={timeoutS} placeholder={String(lateS || DEFAULT_TIMEOUT_S)} onChange={e => setTimeoutS(e.target.value)} style={{ ...inlineInputStyle, margin: 0, width: '56px' }} /> seconds for it to happen
                </label>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '8px', justifyContent: 'space-between', alignItems: 'center', marginTop: '14px', paddingTop: '14px', borderTop: `1px solid ${chrome.border}` }}>
          <span style={{ fontSize: font.size.xs, color: chrome.muted, ...tabular }}>
            {complete.length} to check{checks.length > complete.length ? ` · ${checks.length - complete.length} not filled in (left out)` : ''}
          </span>
          <span style={{ display: 'flex', gap: '8px' }}>
            <button style={secondaryButtonStyle} onClick={onCancel}>Cancel</button>
            <button style={{ ...primaryButtonStyle, opacity: notCalled || complete.length || countOn ? 1 : 0.5 }} disabled={!notCalled && !complete.length && !countOn} onClick={submit}>
              {notCalled ? 'Add check' : `Add ${requests.length > 1 ? `${requests.length} checks` : 'check'}`}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}

// "This request must not be made": typed as a URL pattern (and optional method), for
// calls that must never happen, whether or not the recording ever saw them.
function NotCalledPatternForm({ onCancel, onSubmit }) {
  const [pattern, setPattern] = useState('');
  const [method, setMethod] = useState('');
  const valid = pattern.trim().length > 1;
  return (
    <div style={{ padding: '10px 12px', borderBottom: `1px solid ${chrome.border}`, background: chrome.deep, display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={{ fontSize: font.size.sm, color: chrome.text, lineHeight: 1.45 }}>The test fails if the page contacts an address like this from here on. A * stands for anything.</div>
      <div style={{ display: 'flex', gap: '6px' }}>
        <select value={method} onChange={e => setMethod(e.target.value)} style={{ ...selectStyle, flex: '0 0 auto' }} title="What the page would be doing (the kind of request), or anything" aria-label="What the page would be doing">
          {METHODS.map(m => <option key={m} value={m} title={m || undefined}>{({ '': 'anything', GET: 'asking for it', POST: 'sending it', PUT: 'saving it', PATCH: 'changing it', DELETE: 'deleting it' })[m]}</option>)}
        </select>
        <input value={pattern} onChange={e => setPattern(e.target.value)} placeholder="*/api/orders/*/delete*" style={{ ...inlineInputStyle, margin: 0, flex: 1, minWidth: 0 }} aria-label="The address that must never be contacted" />
      </div>
      <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
        <button style={{ ...secondaryButtonStyle, height: '26px' }} onClick={onCancel}>Cancel</button>
        <button style={{ ...primaryButtonStyle, height: '26px', opacity: valid ? 1 : 0.5 }} disabled={!valid} onClick={() => onSubmit({ notCalled: true, urlPattern: pattern.trim(), method: method || null, occurrence: null })}>Add check</button>
      </div>
    </div>
  );
}

// One header or query parameter in the preview; "+" turns it into a rule.
function ClickableRow({ name, value, onAdd }) {
  const [hover, setHover] = useState(false);
  return (
    <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{ display: 'flex', gap: '10px', fontSize: '11px', lineHeight: 1.5, fontFamily: monoStack, color: T.neutral[200], borderBottom: `1px solid ${chrome.border}`, padding: '4px 4px', margin: '0 -4px', borderRadius: '4px', alignItems: 'baseline', background: hover && onAdd ? chrome.hover : 'transparent' }}>
      <span style={{ color: chrome.muted, minWidth: '110px', maxWidth: '40%', flexShrink: 0, wordBreak: 'break-all' }}>{name}</span>
      <span style={{ wordBreak: 'break-all', flex: 1 }}>{value}</span>
      {onAdd && <button onClick={onAdd} title="Check this value" style={{ ...addBtnStyle, opacity: hover ? 1 : 0.45 }}>+</button>}
    </div>
  );
}

// A rule reads as a sentence: [subject] [name/path] [operator] [value], with a live
// result against the captured request so mistakes show before the check is saved.
function CheckCard({ check, event, paths, onChange, onRemove, technical: showAll = false }) {
  // Open for a rule being filled in, and it stays open: it must not fold up under the typing.
  const [open, setOpen] = useState(() => !isCompleteCheck(check));
  // A rule that is filled in reads as a sentence, also while "More choices" is open: a
  // ticked "It works" turned into "Result code is less than 300" (usability review,
  // 2026-12-06). Its parts show when it is being filled in or after "Change".
  const technical = open;
  // In the plain view a rule about a code or a label has no "Change": its parts are technical.
  const canChange = showAll || !TECHNICAL_FIELDS.has(check.field);
  const subject = subjectFor(check);
  const currentId = subjectId(subject);
  const ops = operatorsFor(subject);
  const opMeta = ops.find(o => o.op === check.op) || ops[0];
  const complete = isCompleteCheck(check);
  // A message nothing answered has no way it ended (0 here; in a run there is none at
  // all, and a rule about it fails): "It works" read "true for what was recorded" on a
  // message that got no answer.
  const noAnswer = complete && check.field === 'status' && !!event && !Number(event.status) && !['notEquals', 'notExists'].includes(check.op);
  const result = !complete ? null : noAnswer ? { passed: false, actual: '', message: 'nothing answered this one' } : previewCheck(check, event);
  const tone = !complete ? chrome.borderStrong : result.passed === true ? T.status.success.solid : result.passed === false ? (check.warnOnly ? T.status.warning.solid : T.status.danger.solid) : chrome.subtle;
  const toneText = !complete ? chrome.subtle : result.passed === true ? T.status.success.dark.fg : result.passed === false ? (check.warnOnly ? T.status.warning.dark.fg : T.status.danger.dark.fg) : chrome.muted;
  const listId = `qa-paths-${check.id}`;

  const changeSubject = (id) => {
    const next = SUBJECTS.find(s => subjectId(s) === id) || SUBJECTS[0];
    const nextOps = operatorsFor(next);
    onChange({
      field: next.field,
      withPath: next.needs === 'path',
      path: next.needs === 'path' ? (check.field === next.field ? check.path : '') : '',
      name: next.needs === 'name' ? (check.field === next.field ? check.name : '') : '',
      op: nextOps.some(o => o.op === check.op) ? check.op : nextOps[0].op,
    });
  };

  return (
    <div style={{ background: chrome.raised, border: `1px solid ${chrome.border}`, borderRadius: radius.md, flexShrink: 0, padding: '8px 10px 8px 12px', display: 'flex', flexDirection: 'column', gap: '6px', boxShadow: `inset 2px 0 0 ${tone}` }}>
      {/* A rule made by a click reads as a sentence; its parts show with "More options". */}
      {!technical && complete && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
          <span data-testid="rule-words" style={{ flex: 1, color: chrome.text, fontSize: font.size.sm, lineHeight: 1.4, wordBreak: 'break-word' }}>{showAll ? (w => w.charAt(0).toUpperCase() + w.slice(1))(callRuleWords(check)) : plainRuleWords(check)}{check.warnOnly ? <span style={{ color: chrome.muted }}> (only warns)</span> : null}</span>
          {canChange && <button onClick={() => setOpen(true)} style={{ background: 'none', border: 'none', padding: '2px 4px', color: chrome.accentText, fontSize: font.size.xs, cursor: 'pointer', fontFamily: fontStack }}>Change</button>}
          <button onClick={onRemove} title="Do not check this" aria-label="Remove rule" style={chromeIconBtn({ size: 22 })}><Icon name="close" size={11} /></button>
        </div>
      )}
      <div style={{ display: !technical && complete ? 'none' : 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
        <select value={currentId} onChange={e => changeSubject(e.target.value)} style={selectStyle} title="What to look at">
          {['Response', 'Request'].map(g => (
            <optgroup key={g} label={g === 'Response' ? 'What came back' : 'What was sent'}>
              {SUBJECTS.filter(s => s.group === g && (showAll || !TECHNICAL_FIELDS.has(s.field) || s.field === check.field)).map(s => <option key={subjectId(s)} value={subjectId(s)}>{s.label}</option>)}
            </optgroup>
          ))}
        </select>
        {subject.needs === 'name' && (
          <input aria-label="Its name" placeholder={subject.field === 'query' ? 'its name in the address' : 'the label’s name'} value={check.name || ''} onChange={e => onChange({ name: e.target.value })} style={{ ...inlineInputStyle, margin: 0, flex: 1 }} />
        )}
        {subject.needs === 'path' && (
          <>
            <input list={listId} placeholder="Where in the data, for example $.total" title="The place of the value inside the data: a $, then the names leading to it, with dots between. $.total is the field called total; $.items[0].id is the id of the first item." value={check.path || ''} onChange={e => onChange({ path: e.target.value })} style={{ ...inlineInputStyle, margin: 0, flex: 1 }} />
            <datalist id={listId}>{(paths || []).map(p => <option key={p} value={p} />)}</datalist>
          </>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: check.warnOnly ? T.status.warning.dark.fg : chrome.muted, whiteSpace: 'nowrap', cursor: 'pointer' }} title="When this is not true the test still passes and only says so">
          <input type="checkbox" checked={!!check.warnOnly} onChange={e => onChange({ warnOnly: e.target.checked })} style={{ ...checkboxStyle, width: '12px', height: '12px' }} /> only warn me
        </label>
        <button onClick={onRemove} title="Do not check this" aria-label="Remove rule" style={chromeIconBtn({ size: 22 })}><Icon name="close" size={11} /></button>
      </div>
      <div style={{ display: !technical && complete ? 'none' : 'flex', gap: '6px', alignItems: 'center' }}>
        <select value={check.op} onChange={e => onChange({ op: e.target.value })} style={{ ...selectStyle, flex: '0 0 42%' }} title="How to compare">
          {ops.map(o => <option key={o.op} value={o.op}>{o.label}</option>)}
        </select>
        {opMeta?.value !== false && (
          <input
            placeholder={opMeta?.hint || (subject.kind === 'number' ? 'a number' : 'what you expect')}
            value={check.value ?? ''}
            onChange={e => onChange({ value: e.target.value })}
            style={{ ...inlineInputStyle, margin: 0, flex: 1 }}
          />
        )}
      </div>
      <div style={{ fontSize: font.size.xs, color: toneText, display: 'flex', gap: '6px', alignItems: 'baseline', minHeight: '14px', lineHeight: 1.4, wordBreak: 'break-word' }}>
        {!complete ? <span style={{ color: chrome.subtle }}>Fill this in to see whether it is true</span>
          : result.passed === true ? <span>✓ true for what was recorded</span>
          : result.passed === false ? <span>{check.warnOnly ? '! not true now (would only warn)' : '✗ not true now'}{result.actual !== '' ? ` · it is: ${result.actual.length > 60 ? result.actual.slice(0, 60) + '…' : result.actual}` : ''}{result.message ? ` · ${result.message}` : ''}</span>
          : <span>{result.message}</span>}
      </div>
    </div>
  );
}

function FilterChip({ children, active, onClick }) {
  return (
    <button onClick={onClick} aria-pressed={active} style={{ whiteSpace: 'nowrap', flexShrink: 0,
      background: active ? chrome.accentSoft : 'transparent',
      border: `1px solid ${active ? alpha(T.brand[400], 0.4) : chrome.borderStrong}`,
      color: active ? chrome.accentText : chrome.muted,
      borderRadius: radius.pill, height: '24px',
      padding: '0 10px', fontSize: font.size.xs, fontWeight: font.weight.medium, cursor: 'pointer',
      fontFamily: fontStack, transition: transition(),
    }}>{children}</button>
  );
}

// An icon with its word beside it: an icon alone did not say what it does.
function IconButton({ children, onClick, title, word = '', active = false }) {
  const [hover, setHover] = useState(false);
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title} aria-pressed={active || undefined}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{ ...chromeIconBtn({ active }), ...(word ? { width: 'auto', padding: '0 8px', gap: '5px', display: 'inline-flex', alignItems: 'center', fontSize: font.size.xs, fontWeight: font.weight.medium, fontFamily: fontStack, border: `1px solid ${chrome.border}` } : {}), color: active ? chrome.accentText : hover ? chrome.text : chrome.muted, background: active ? chrome.accentSoft : hover ? chrome.hover : 'transparent' }}>{children}{word ? <span>{word}</span> : null}</button>
  );
}
const textLinkStyle = { background: 'none', border: 'none', padding: 0, margin: 0, color: chrome.accentText, fontSize: font.size.xs, fontFamily: fontStack, cursor: 'pointer', textDecoration: 'underline' };

// Tabs inside a pane: a small segmented control.
function Segmented({ value, onChange, options }) {
  return (
    <div role="tablist" style={{ display: 'inline-flex', padding: '2px', gap: '2px', background: chrome.raised, border: `1px solid ${chrome.border}`, borderRadius: radius.md }}>
      {options.map(o => {
        const on = o === value;
        return (
          <button key={o} role="tab" aria-selected={on} onClick={() => onChange(o)} style={{
            height: '22px', padding: '0 10px', borderRadius: '6px', border: 'none', cursor: 'pointer',
            background: on ? alpha(T.neutral[0], 0.1) : 'transparent', color: on ? chrome.text : chrome.muted,
            boxShadow: on ? `0 1px 2px ${alpha(T.neutral[950], 0.5)}, inset 0 1px 0 ${alpha(T.neutral[0], 0.06)}` : 'none',
            fontSize: font.size.xs, fontWeight: font.weight.medium, fontFamily: fontStack, transition: transition(),
          }}>{({ response: 'What came back', request: 'What was sent', headers: 'Labels (headers)' })[o] || o}</button>
        );
      })}
    </div>
  );
}

const focusOn = (e) => { e.currentTarget.style.borderColor = chrome.accent; e.currentTarget.style.boxShadow = focusRing(true); };
const focusOff = (e) => { e.currentTarget.style.borderColor = chrome.borderStrong; e.currentTarget.style.boxShadow = 'none'; };

const sectionLabelStyle = { ...eyebrow(true), fontFamily: fontStack };
// Host pages style bare inputs (width: 100%, padding, appearance); pin the checkbox's box.
const checkboxStyle = { width: '14px', height: '14px', minWidth: 0, margin: 0, padding: 0, flex: '0 0 auto', accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'checkbox', cursor: 'pointer' };

const panelStyle = {
  ...darkSurface({ r: radius.xl }),
  position: 'fixed', right: '12px', top: '56px', maxHeight: 'calc(100vh - 116px)', width: '372px', maxWidth: 'calc(100vw - 24px)',
  display: 'flex', flexDirection: 'column', overflow: 'hidden',
  zIndex: 2147483646,
  pointerEvents: 'auto',
};

const headerStyle = {
  padding: '0 8px 0 14px', height: '48px',
  borderBottom: `1px solid ${chrome.border}`,
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  flexShrink: 0,
};

const listStyle = {
  flex: 1, overflowY: 'auto', overflowAnchor: 'auto',
  fontFamily: monoStack,
};

const groupHeaderStyle = {
  position: 'sticky', top: 0, zIndex: 1,
  display: 'flex', alignItems: 'center', gap: '8px',
  padding: '0 12px', height: '28px', background: chrome.raised,
  fontFamily: fontStack,
  borderBottom: `1px solid ${chrome.border}`,
};
// The step's own words lead; the page it happened on is secondary and gives way first.
const groupTitleStyle = {
  fontSize: font.size.sm, color: chrome.text, fontWeight: font.weight.semibold,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flexShrink: 1, minWidth: '80px',
};
const groupPageStyle = {
  fontSize: '10.5px', color: chrome.subtle, fontFamily: monoStack,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0,
};
const groupCountStyle = {
  fontSize: '10.5px', color: chrome.muted, flexShrink: 0, marginLeft: 'auto', ...tabular,
};

const actionBarStyle = {
  padding: '10px 12px',
  borderTop: `1px solid ${chrome.border}`,
  background: chrome.raised,
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  gap: '8px',
};

const primaryButtonStyle = {
  ...chromeBtn({ solid: true }),
  height: '30px', padding: '0 12px', fontWeight: font.weight.semibold,
  boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}`,
};

const secondaryButtonStyle = {
  ...chromeBtn(),
  height: '30px', padding: '0 12px', color: chrome.text,
  border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03),
};

const modalOverlayStyle = {
  // No dark, blurred layer over the site: the window stands on the page, which stays
  // readable around it (independent review, 2026-12-18). Clicks beside it still do not
  // reach the page, so nothing is recorded by accident while it is open.
  position: 'fixed', inset: 0, background: 'transparent',
  zIndex: 2147483647,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  pointerEvents: 'auto',
};

const inlineInputStyle = {
  width: '100%', height: '28px', boxSizing: 'border-box',
  background: chrome.deep, border: `1px solid ${chrome.borderStrong}`, color: T.neutral[200],
  padding: '0 8px', borderRadius: radius.sm, fontSize: '11px',
  marginTop: '4px', marginBottom: '4px', outline: 'none',
  fontFamily: monoStack,
};

const searchRowStyle = {
  padding: '10px 12px 6px',
  display: 'flex',
  gap: '6px',
  flexShrink: 0,
};

const chipRowStyle = {
  flexWrap: 'wrap',
  padding: '4px 12px 10px',
  borderBottom: `1px solid ${chrome.border}`,
  display: 'flex',
  gap: '6px',
  flexShrink: 0,
};

const searchInputStyle = {
  width: '100%', height: '30px',
  background: chrome.deep,
  border: `1px solid ${chrome.borderStrong}`,
  borderRadius: radius.md,
  color: chrome.text,
  fontSize: font.size.sm,
  padding: '0 28px 0 30px',
  outline: 'none',
  fontFamily: fontStack,
  boxSizing: 'border-box', transition: transition(),
};

const wideModalStyle = {
  ...darkSurface({ r: radius.xl }),
  padding: '20px', width: '720px', maxWidth: '95vw', maxHeight: '90vh',
  overflowY: 'auto',
  boxShadow: `0 24px 64px -12px ${alpha(T.neutral[950], 0.8)}, 0 0 0 1px ${alpha(T.neutral[0], 0.06)}`,
  animation: 'qa-pop-in 160ms cubic-bezier(0.2, 0, 0, 1)',
};

const selectStyle = {
  width: 'auto', background: chrome.deep, border: `1px solid ${chrome.borderStrong}`, color: T.neutral[200],
  borderRadius: radius.sm, height: '28px', padding: '0 6px', fontSize: '11px', flex: 1,
  cursor: 'pointer', fontFamily: fontStack, colorScheme: 'dark',
};

const addBtnStyle = {
  background: chrome.accentSoft, color: chrome.accentText, border: 'none',
  borderRadius: '4px', padding: '0 5px', fontSize: '10px', fontWeight: font.weight.bold,
  cursor: 'pointer', lineHeight: '16px', flexShrink: 0, fontFamily: fontStack,
};
