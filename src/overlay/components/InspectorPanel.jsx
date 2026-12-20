import { useState, useRef, useEffect } from 'react';
import { panelPlace } from './panelPlace.js';
import { T, alpha, light, lightSurface, lightBtn, input, badge, dot, eyebrow, radius, font, fontStack, monoStack, tabular, transition, focusRing } from '../../design/ui.js';
import Icon from './Icons.jsx';

// The design checks panel. "Figma": paste a link to a file, a page or one frame, tick the
// designs this test should compare, then click the parts of the page each one shows (the
// panel steps aside for that; content/index.js `startDesignRound`). "Checks": what this
// recording holds. The project keeps only the Figma token; which file is the link's
// business, so a desktop file and a phone file are two links pasted one after the other.
// What is compared (colours, typography, …) is ticked on the test's page, not here.
const TYPE_WORDS = { FRAME: 'Frame', COMPONENT: 'Component', COMPONENT_SET: 'Component set', INSTANCE: 'Component', TEXT: 'Text', GROUP: 'Group', SECTION: 'Section', CANVAS: 'Page' };
export const typeWords = (type) => TYPE_WORDS[type] || 'Shape';
// "Frame · 390 × 64", and for a text what it says.
export function rowDetail(row) {
  const size = row.width > 0 && row.height > 0 ? ` · ${Math.round(row.width)} × ${Math.round(row.height)}` : '';
  const says = row.type === 'TEXT' && row.text ? ` · “${row.text.length > 28 ? `${row.text.slice(0, 27)}…` : row.text}”` : '';
  return `${typeWords(row.type)}${size}${says}`;
}

export default function InspectorPanel({
  figmaConnected,
  design,
  savedChecks,
  designNow,
  activeInspectorTab,
  onOpenProjectSettings,
  onRecheckFigma,
  onDesignLink,
  onDesignPage,
  onDesignTick,
  onDesignOpenRow,
  onDesignStart,
  onSetInspectorTab,
  onDeleteSavedCheck,
  onClose,
}) {
  const [position, setPosition] = useState({ x: window.innerWidth - 444, y: 60 });
  // The window may be a phone's width (a phone design is checked at the phone's size): the
  // panel is never wider than the window and never hangs over its edge, also after the
  // window changed size while it was open.
  const [win, setWin] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = () => setWin({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // The recorder's toolbar, looked at twice a second: it moves by itself (a cookie bar, the
  // end of the page), and the panel ends above it (panelPlace.js).
  const panelRef = useRef(null);
  const [dock, setDock] = useState(null);
  useEffect(() => {
    const read = () => {
      const el = panelRef.current?.getRootNode?.().querySelector?.('[data-qa-dock="toolbar"]');
      const r = el ? el.getBoundingClientRect() : null;
      const next = r && r.width ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) } : null;
      setDock(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    read();
    const timer = setInterval(read, 500);
    return () => clearInterval(timer);
  }, []);
  const place = panelPlace(position, win, dock);
  const [dragging, setDragging] = useState(false);
  const dragOffset = useRef({ x: 0, y: 0 });

  const handleMouseDown = (e) => {
    if (e.target.closest('[data-no-drag]')) return;
    setDragging(true);
    dragOffset.current = { x: e.clientX - place.left, y: e.clientY - place.top };
  };

  useEffect(() => {
    if (!dragging) return;
    const move = (e) => setPosition({ x: e.clientX - dragOffset.current.x, y: e.clientY - dragOffset.current.y });
    const up = () => setDragging(false);
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    return () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
  }, [dragging]);

  const activeTab = activeInspectorTab || 'figma';
  const checks = savedChecks || [];
  const designCount = checks.filter(c => c.kind === 'visual').length;
  const spacingCount = checks.filter(c => c.kind === 'spacing').length;
  const d = design || {};
  const ticked = d.ticked || [];

  return (
    <div ref={panelRef} style={{
      position: 'fixed', left: `${place.left}px`, top: `${place.top}px`,
      ...lightSurface({ r: radius.xl }),
      width: `${place.width}px`, maxHeight: `${place.maxHeight}px`,
      fontSize: font.size.md,
      display: 'flex', flexDirection: 'column',
      overflow: 'hidden', zIndex: 2147483646,
      userSelect: 'none',
    }}>

      {/* ── Header ── */}
      <div
        onMouseDown={handleMouseDown}
        style={{
          background: light.bg,
          padding: '0 8px 0 10px', height: '46px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          cursor: dragging ? 'grabbing' : 'grab',
          flexShrink: 0,
        }}
        title="Drag to move"
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span aria-hidden="true" style={{ color: light.subtle, display: 'flex' }}><Icon name="grip" size={14} /></span>
          <span aria-hidden="true" style={{ width: '22px', height: '22px', borderRadius: radius.sm, background: T.brand[600], color: T.neutral[0], display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}` }}><Icon name="check" size={13} style={{ strokeWidth: 2.2 }} /></span>
          <span style={{ fontWeight: font.weight.semibold, color: light.text, fontSize: font.size.base, letterSpacing: '-0.01em' }}>Design checks</span>
        </div>
        <button data-no-drag onClick={onClose} aria-label="Close design checks" title="Close" style={{ ...lightBtn({ tone: 'ghost', size: 'sm' }), width: '28px', height: '28px', padding: 0 }}
          onMouseEnter={e => { e.currentTarget.style.background = light.hover; e.currentTarget.style.color = light.text; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = light.muted; }}>
          <Icon name="close" />
        </button>
      </div>

      {/* ── Tabs ── */}
      <div role="tablist" style={{ display: 'flex', gap: '4px', padding: '0 10px', borderBottom: `1px solid ${light.border}`, background: light.bg, flexShrink: 0 }}>
        {[
          { id: 'figma', label: 'Figma', count: designCount },
          { id: 'checks', label: 'Checks', count: checks.length },
        ].map(({ id, label, count }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              data-no-drag
              role="tab"
              aria-selected={isActive}
              onClick={() => onSetInspectorTab(id)}
              style={{
                padding: '0 8px', height: '36px', fontSize: font.size.md, fontFamily: fontStack,
                fontWeight: font.weight.medium,
                color: isActive ? light.text : light.muted,
                background: 'none', border: 'none', cursor: 'pointer',
                boxShadow: isActive ? `inset 0 -2px 0 ${T.brand[600]}` : 'none',
                marginBottom: '-1px',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', transition: transition(),
              }}
            >
              {label}
              {count > 0 && (
                <span style={{ ...badge(isActive ? 'brand' : 'neutral'), height: '16px', borderRadius: radius.pill, padding: '0 5px' }}>{count}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* ── Figma Tab ── */}
      {activeTab === 'figma' && (
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', display: 'flex', flexDirection: 'column' }}>

          {/* No token on the project: it is saved once, on the dashboard. A token is never
              typed into this panel, which sits on the site under test. */}
          {!figmaConnected && (
            <div style={{ margin: '12px', padding: '12px', border: `1px solid ${T.status.warning.border}`, borderRadius: radius.lg, background: T.status.warning.bg }}>
              <div style={{ fontSize: font.size.md, fontWeight: font.weight.semibold, color: T.status.warning.fg, marginBottom: '4px' }}>
                Add a Figma token to this project first
              </div>
              <div style={{ fontSize: font.size.sm, lineHeight: 1.5, color: light.muted, marginBottom: '10px' }}>
                Any member can save one in the project’s settings on the dashboard, under “Design checks”. Then come back here and paste a Figma link.
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button data-no-drag onClick={() => onOpenProjectSettings && onOpenProjectSettings()} style={lightBtn({ primary: true })}>
                  Open the project’s settings <Icon name="external" size={12} />
                </button>
                <button data-no-drag onClick={() => onRecheckFigma && onRecheckFigma()} style={btn}>
                  Check again
                </button>
              </div>
            </div>
          )}

          {figmaConnected && (
            <div data-no-drag style={{ padding: '12px 12px 10px', borderBottom: `1px solid ${light.border}` }}>
              <div style={{ ...eyebrow(false), marginBottom: '6px' }}>Figma link</div>
              <LinkField value={d.link || ''} busy={!!d.loading} onSubmit={onDesignLink} />
              <div style={{ fontSize: font.size.xs, color: light.subtle, marginTop: '6px', lineHeight: 1.45 }}>
                A link to a file, a page or one frame. In Figma: right-click, Copy link.
              </div>
            </div>
          )}

          {figmaConnected && d.error && (
            <div role="alert" style={{ margin: '12px', padding: '10px 12px', border: `1px solid ${T.status.danger.border}`, borderRadius: radius.lg, background: T.status.danger.bg, color: T.status.danger.fg, fontSize: font.size.sm, lineHeight: 1.5 }}>
              {d.error}
            </div>
          )}

          {figmaConnected && d.loading && !d.rows && (
            <div style={{ padding: '24px 20px', textAlign: 'center', fontSize: font.size.sm, color: light.muted }}>Reading the designs from Figma…</div>
          )}

          {figmaConnected && d.rows && (
            <>
              <div data-no-drag style={{ padding: '8px 12px', borderBottom: `1px solid ${light.border}`, background: light.raised, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: font.size.sm, fontWeight: font.weight.semibold, color: light.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '200px' }} title={d.file?.name || ''}>{d.file?.name || 'Figma file'}</span>
                {(d.pages || []).length > 1 ? (
                  <select data-no-drag aria-label="The page of the Figma file" value={d.page?.id || ''} onChange={e => onDesignPage && onDesignPage(e.target.value)} disabled={!!d.loading}
                    style={{ ...input(), height: '26px', width: 'auto', maxWidth: '160px', fontSize: font.size.sm, padding: '0 6px' }}>
                    {d.pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                ) : d.page ? <span style={{ fontSize: font.size.sm, color: light.muted }}>· page “{d.page.name}”</span> : null}
              </div>
              <div style={{ padding: '8px 12px 4px', fontSize: font.size.sm, color: light.muted, lineHeight: 1.45 }}>
                {d.rows.length === 0 ? 'Nothing to compare was found at this link. Paste the link to a frame.' : 'Tick what this test should compare. The arrow beside a design opens what is inside it.'}
              </div>
              <div data-no-drag data-qa-design-list style={{ flex: 1, minHeight: '80px', overflowY: 'auto', padding: '0 6px 8px' }}>
                {d.rows.map(row => (
                  <DesignRow key={row.id} row={row} depth={0} ticked={ticked} opening={d.opening || {}} startOpen={d.rows.length === 1}
                    onTick={onDesignTick} onOpen={onDesignOpenRow} />
                ))}
              </div>
            </>
          )}

          {figmaConnected && !d.rows && !d.loading && !d.error && (
            <div style={{ padding: '24px 20px', textAlign: 'center' }}>
              <div aria-hidden="true" style={{ width: '36px', height: '36px', margin: '0 auto 12px', borderRadius: radius.md, background: T.brand[50], border: `1px solid ${T.brand[100]}`, color: T.brand[600], display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="target" size={18} /></div>
              <div style={{ fontWeight: font.weight.semibold, color: light.text, fontSize: font.size.base, marginBottom: '4px', letterSpacing: '-0.01em' }}>Which designs should the page match?</div>
              <div style={{ fontSize: font.size.sm, color: light.muted, lineHeight: 1.5 }}>
                Paste a Figma link above. For a phone design: make the window that size first, then paste the phone design’s link. The size change is kept as a step.
              </div>
            </div>
          )}

          {figmaConnected && d.rows && d.rows.length > 0 && (
            <div data-no-drag style={{ padding: '10px 12px', borderTop: `1px solid ${light.border}`, background: light.bg, flexShrink: 0 }}>
              <button data-no-drag data-qa-design-start disabled={ticked.length === 0} onClick={() => onDesignStart && onDesignStart()}
                style={{ ...lightBtn({ primary: true }), width: '100%', height: '34px', justifyContent: 'center', opacity: ticked.length === 0 ? 0.5 : 1, cursor: ticked.length === 0 ? 'default' : 'pointer' }}>
                {ticked.length === 0 ? 'Tick a design first' : ticked.length === 1 ? 'Check the one ticked' : `Check the ${ticked.length} ticked`}
              </button>
              <div style={{ fontSize: font.size.xs, color: light.subtle, marginTop: '6px', lineHeight: 1.45 }}>
                Next you click the parts of the page each one shows. What is compared is set on the test’s page.
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Checks Tab: every design and spacing check this recording holds ── */}
      {activeTab === 'checks' && (
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
          <div style={{ padding: '8px 12px', borderBottom: `1px solid ${light.border}`, background: light.raised }}>
            <span style={{ fontSize: font.size.xs, color: light.muted, lineHeight: 1.45 }}>
              Saved to the recording in the order they were added. Each one runs as a step.
            </span>
          </div>

          {checks.length === 0 ? (
            <div style={{ padding: '32px 20px', textAlign: 'center' }}>
              <div aria-hidden="true" style={{ width: '36px', height: '36px', margin: '0 auto 12px', borderRadius: radius.md, background: light.raised, border: `1px solid ${light.border}`, color: light.subtle, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={18} /></div>
              <div style={{ fontSize: font.size.base, color: light.text, fontWeight: font.weight.semibold, letterSpacing: '-0.01em' }}>No checks saved yet</div>
              <div style={{ fontSize: font.size.sm, color: light.muted, marginTop: '4px', lineHeight: 1.5 }}>
                Paste a Figma link on the “Figma” tab and tick a design, or use “Add check”, then “Spacing or padding” on the toolbar.
              </div>
            </div>
          ) : (
            <div>
              {checks.map(check => (
                <SavedCheckRow
                  key={check.checkKey}
                  check={check}
                  now={check.kind === 'visual' ? designNow?.[check.checkKey] : null}
                  onDelete={() => onDeleteSavedCheck(check.checkKey)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Stats ── */}
      <div style={{
        padding: '0 12px', height: '30px', alignItems: 'center', borderTop: `1px solid ${light.border}`, background: light.raised,
        display: 'flex', justifyContent: 'space-between', flexShrink: 0,
      }}>
        <span style={{ fontSize: font.size.xs, color: light.muted, ...tabular }}>
          {designCount} design · {spacingCount} spacing
        </span>
      </div>
    </div>
  );
}

// One saved check: kind, readable name, what it expects, whether the backend has it. A
// design check added on this page also says how the page compares with the design NOW
// (`now`: the same report a run makes, with the things the test ticked); the run's report
// is the verdict.
function SavedCheckRow({ check, now, onDelete }) {
  const d = check.data || {};
  const isDesign = check.kind === 'visual';
  const [open, setOpen] = useState(false);
  const parts = Array.isArray(d.parts) && d.parts.length ? d.parts : [d];
  const nowTone = !now ? null : now.verdict === 'same' ? 'success' : now.verdict === 'different' ? 'warning' : 'neutral';
  const nowWords = !now ? '' : now.loading ? 'Comparing…' : now.verdict === 'same' ? 'Same as the design now' : now.verdict === 'different' ? `${now.differences} difference${now.differences === 1 ? '' : 's'} now` : 'Not compared';
  return (
    <div style={{ padding: '10px 12px', borderBottom: `1px solid ${light.border}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <span style={{ ...badge(isDesign ? 'brand' : 'neutral'), flexShrink: 0 }}>{isDesign ? 'Design' : 'Spacing'}</span>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: font.size.md, fontWeight: font.weight.medium, color: light.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={check.label}>
            {isDesign ? (d.figmaNodeName || check.label) : check.label}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px', flexWrap: 'wrap' }}>
            {isDesign ? (
              <span style={{ fontSize: font.size.xs, color: light.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '230px' }} title={parts.map(p => p.elementLabel || p.elementSelector).join(', ')}>
                {parts.length === 1 ? (parts[0].elementLabel || <code style={{ fontSize: '10.5px', fontFamily: monoStack }}>{parts[0].elementSelector}</code>) : `${parts.length} parts of the page`}
              </span>
            ) : (
              <>
                {d.expectedH != null && <span style={{ fontSize: '10.5px', fontFamily: monoStack, fontWeight: font.weight.semibold, color: T.brand[700] }}>H {d.expectedH}px</span>}
                {d.expectedV != null && <span style={{ fontSize: '10.5px', fontFamily: monoStack, fontWeight: font.weight.semibold, color: T.brand[700] }}>V {d.expectedV}px</span>}
                <span style={{ fontSize: '10.5px', fontFamily: monoStack, color: light.subtle }}>±{d.tolerance ?? 4}px</span>
              </>
            )}
          </div>
        </div>

        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: font.size.xs, fontWeight: font.weight.medium, flexShrink: 0, color: check.id ? T.status.success.fg : light.muted }} title={check.id ? 'Stored in the recording' : 'Being sent to the recording'}>
          <span style={{ ...dot(check.id ? T.status.success.solid : T.neutral[300], 6), animation: check.id ? 'none' : 'qa-pulse 1.2s ease-in-out infinite' }} />
          {check.id ? 'Saved' : 'Saving…'}
        </span>

        <button data-no-drag onClick={onDelete} title="Remove this check from the recording" aria-label="Remove this check from the recording" style={{ ...lightBtn({ tone: 'ghost', size: 'sm' }), width: '24px', padding: 0, color: light.subtle }}
          onMouseEnter={(e) => { e.currentTarget.style.color = T.status.danger.fg; e.currentTarget.style.background = T.status.danger.bg; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = light.subtle; e.currentTarget.style.background = 'transparent'; }}
        ><Icon name="close" size={12} /></button>
      </div>

      {now && (
        <div style={{ marginTop: '6px', paddingLeft: '2px' }}>
          <button data-no-drag data-qa-design-now disabled={!now.lines || now.lines.length === 0} onClick={() => setOpen(o => !o)}
            title="How the page compares with the design right now. The run's report is the verdict."
            style={{ ...badge(nowTone || 'neutral'), border: 'none', cursor: now.lines && now.lines.length ? 'pointer' : 'default', fontFamily: fontStack }}>
            {nowWords}{now.lines && now.lines.length ? (open ? ' ▴' : ' ▾') : ''}
          </button>
          {open && now.lines && (
            <ul style={{ margin: '6px 0 0', padding: '0 0 0 16px', fontSize: font.size.xs, color: light.muted, lineHeight: 1.5 }}>
              {now.lines.slice(0, 8).map((line, i) => <li key={i}>{line}</li>)}
              {now.lines.length > 8 && <li>and {now.lines.length - 8} more: the run’s report lists them all</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

const btn = lightBtn();

// The link field: Enter or the button reads the designs. The last link stays in the field
// (the next page of the site usually wants the same file).
function LinkField({ value, busy, onSubmit }) {
  const [text, setText] = useState(value || '');
  useEffect(() => { setText(value || ''); }, [value]);
  const submit = () => { const link = text.trim(); if (link && !busy && onSubmit) onSubmit(link); };
  return (
    <div style={{ display: 'flex', gap: '6px' }}>
      <input
        data-no-drag
        data-qa-design-link
        aria-label="Figma link"
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') submit(); }}
        placeholder="https://www.figma.com/design/…"
        onFocus={e => { e.currentTarget.style.borderColor = T.brand[500]; e.currentTarget.style.boxShadow = focusRing(false); }}
        onBlur={e => { e.currentTarget.style.borderColor = light.borderStrong; e.currentTarget.style.boxShadow = 'none'; }}
        style={{ ...input(), flex: 1, minWidth: 0, height: '32px', fontSize: font.size.sm, userSelect: 'text' }}
      />
      <button data-no-drag onClick={submit} disabled={busy || !text.trim()} style={{ ...lightBtn({ primary: true }), height: '32px', opacity: busy || !text.trim() ? 0.6 : 1 }}>
        {busy ? 'Reading…' : 'Show designs'}
      </button>
    </div>
  );
}

// One design of the list, with what is inside it behind the arrow. A row whose inside was
// not sent (`more`: the list is cut at four levels) asks for it when it is opened.
function DesignRow({ row, depth, ticked, opening, startOpen = false, onTick, onOpen }) {
  const [open, setOpen] = useState(startOpen);
  const kids = row.children || [];
  const canOpen = kids.length > 0 || row.more === true;
  const on = ticked.includes(row.id);
  const toggleOpen = () => { const next = !open; setOpen(next); if (next && row.more && !kids.length && onOpen) onOpen(row); };
  return (
    <div>
      <div data-qa-design-row={row.id} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '5px 6px', paddingLeft: `${6 + depth * 16}px`, borderRadius: radius.md, background: on ? T.brand[50] : 'transparent' }}>
        {canOpen ? (
          <button data-no-drag onClick={toggleOpen} aria-expanded={open} aria-label={open ? `Close ${row.name}` : `Show what is inside ${row.name}`}
            style={{ width: '24px', height: '24px', border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: light.text, fontSize: '13px', lineHeight: 1, flexShrink: 0, borderRadius: radius.sm }}>{open ? '▾' : '▸'}</button>
        ) : <span style={{ width: '24px', flexShrink: 0 }} />}
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0, cursor: 'pointer' }}>
          <input data-no-drag type="checkbox" checked={on} onChange={() => onTick && onTick(row)} style={{ width: '14px', height: '14px', margin: 0, accentColor: T.brand[600], flexShrink: 0, cursor: 'pointer' }} />
          <span style={{ minWidth: 0, flex: 1 }}>
            <span style={{ display: 'block', fontSize: font.size.md, fontWeight: font.weight.medium, color: light.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.name}>{row.name}</span>
            <span style={{ display: 'block', fontSize: font.size.xs, color: light.subtle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', ...tabular }}>{rowDetail(row)}</span>
          </span>
        </label>
      </div>
      {open && opening[row.id] && <div style={{ padding: '4px 6px', paddingLeft: `${36 + (depth + 1) * 16}px`, fontSize: font.size.xs, color: light.muted }}>Reading from Figma…</div>}
      {open && kids.map(child => (
        <DesignRow key={child.id} row={child} depth={depth + 1} ticked={ticked} opening={opening} onTick={onTick} onOpen={onOpen} />
      ))}
    </div>
  );
}
