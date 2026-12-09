import { useState, useRef, useEffect } from 'react';
import NodeAccordion from './NodeAccordion';
import ComparisonTable from './ComparisonTable';
import FigmaCarousel from './FigmaCarousel';
import ChildrenAccordion from './ChildrenAccordion';
import { T, alpha, light, lightSurface, lightBtn, input, badge, dot, eyebrow, radius, font, fontStack, monoStack, tabular, transition, focusRing, scoreTone } from '../../design/ui.js';
import Icon from './Icons.jsx';
import { GROUP_IDS, DEFAULT_GROUPS, normalizeGroups } from '../../inspector/PropertyComparator.js';

// The property groups a design check can compare, in the person's words.
export const GROUP_LABELS = { color: 'Colour', typography: 'Typography', size: 'Size', spacing: 'Spacing', border: 'Border' };
const GROUP_HINTS = {
  color: 'Text colour, background colour, opacity',
  typography: 'Font, size, weight, style, line height, letter spacing, alignment, decoration, case',
  size: 'Width and height',
  spacing: 'Padding and the gap between children',
  border: 'Border width, border colour, corner radius',
};

export default function InspectorPanel({
  figmaNodes,
  mappedElements,
  activeNodeId,
  comparisonResult,
  figmaBrowserState,
  figmaConnected,
  childMatches,
  childStats,
  childLoading,
  childImages,
  comparisonResults,
  savedChecks,
  activeInspectorTab,
  onSelectNode,
  onStartElementPick,
  onRemoveMapping,
  onOpenProjectSettings,
  onRecheckFigma,
  onScrollToElement,
  onChildStartPick,
  onDeleteNode,
  onDeleteChild,
  onSetInspectorTab,
  onDeleteSavedCheck,
  compareGroups,
  onSetCompareGroups,
  onClose,
}) {
  const [position, setPosition] = useState({ x: window.innerWidth - 444, y: 60 });
  const [dragging, setDragging] = useState(false);
  const dragOffset = useRef({ x: 0, y: 0 });

  const handleMouseDown = (e) => {
    if (e.target.closest('[data-no-drag]')) return;
    setDragging(true);
    dragOffset.current = { x: e.clientX - position.x, y: e.clientY - position.y };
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
  const groups = normalizeGroups(compareGroups) || DEFAULT_GROUPS;

  return (
    <div style={{
      position: 'fixed', left: `${position.x}px`, top: `${position.y}px`,
      ...lightSurface({ r: radius.xl }),
      width: '400px', maxHeight: '82vh',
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
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>

          {/* No Figma file or token on the project: it is set up once, on the dashboard.
              A token is never typed into this panel, which sits on the site under test. */}
          {!figmaConnected && (
            <div style={{ margin: '12px', padding: '12px', border: `1px solid ${T.status.warning.border}`, borderRadius: radius.lg, background: T.status.warning.bg }}>
              <div style={{ fontSize: font.size.md, fontWeight: font.weight.semibold, color: T.status.warning.fg, marginBottom: '4px' }}>
                Connect Figma to this project first
              </div>
              <div style={{ fontSize: font.size.sm, lineHeight: 1.5, color: light.muted, marginBottom: '10px' }}>
                This project has no Figma file and access token yet. Add them in the project's settings in the dashboard, then come back here.
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button data-no-drag onClick={() => onOpenProjectSettings && onOpenProjectSettings()} style={lightBtn({ primary: true })}>
                  Open the dashboard <Icon name="external" size={12} />
                </button>
                <button data-no-drag onClick={() => onRecheckFigma && onRecheckFigma()} style={btn}>
                  Check again
                </button>
              </div>
            </div>
          )}

          {figmaConnected && (
            <div style={{ padding: '0 12px', height: '32px', borderBottom: `1px solid ${light.border}`, background: light.raised, display: 'flex', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={dot(T.status.success.solid, 6)} />
                <span style={{ fontSize: font.size.sm, color: light.text, fontWeight: font.weight.medium }}>Figma connected</span>
              </div>
            </div>
          )}

          {/* What a design check compares. The choice is stored with each check added
              from now on (visualCheckData.compareGroups) and the scores below follow it. */}
          {figmaConnected && (
            <div data-no-drag data-qa-compare-groups style={{ padding: '10px 12px', borderBottom: `1px solid ${light.border}` }}>
              <div style={{ ...eyebrow(false), marginBottom: '6px' }}>New checks compare</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                {GROUP_IDS.map((id) => {
                  const on = groups.includes(id);
                  const last = on && groups.length === 1;
                  return (
                    <button
                      key={id}
                      data-no-drag
                      data-group={id}
                      aria-pressed={on}
                      disabled={last}
                      title={last ? 'A check compares at least one group' : GROUP_HINTS[id]}
                      onClick={() => onSetCompareGroups && onSetCompareGroups(on ? groups.filter(g => g !== id) : [...groups, id])}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: '4px', height: '24px',
                        fontSize: font.size.xs, fontWeight: font.weight.medium, padding: '0 9px', borderRadius: radius.pill, cursor: last ? 'default' : 'pointer', fontFamily: fontStack,
                        border: `1px solid ${on ? T.brand[200] : light.border}`,
                        background: on ? T.brand[50] : light.bg, color: on ? T.brand[700] : light.muted, transition: transition(),
                      }}
                    >{on ? '✓ ' : ''}{GROUP_LABELS[id]}</button>
                  );
                })}
              </div>
              {(groups.includes('size') || groups.includes('spacing')) && (
                <div style={{ fontSize: font.size.xs, color: light.subtle, marginTop: '6px', lineHeight: 1.45 }}>
                  Size and spacing change with the window: a check that compares them can fail on another screen size.
                </div>
              )}
            </div>
          )}

          {/* Action row */}
          {figmaNodes && figmaNodes.length > 0 && (
            <div style={{ padding: '8px 12px', borderBottom: `1px solid ${light.border}`, display: 'flex', gap: '6px', alignItems: 'center' }}>
              <span style={{ ...eyebrow(false), flex: 1 }}>Frames</span>
              <AddNodeInline onSelectNode={onSelectNode} compact />
            </div>
          )}

          {/* Nodes */}
          {figmaNodes && figmaNodes.length > 0 ? (
            <NodeAccordion
              nodes={figmaNodes}
              mappedElements={mappedElements}
              activeNodeId={activeNodeId}
              comparisonResults={comparisonResults}
              onSelectNode={onSelectNode}
              onStartElementPick={onStartElementPick}
              onRemoveMapping={onRemoveMapping}
              onDeleteNode={onDeleteNode}
            />
          ) : (
            <div style={{ padding: '28px 20px', textAlign: 'center' }}>
              <div aria-hidden="true" style={{ width: '36px', height: '36px', margin: '0 auto 12px', borderRadius: radius.md, background: T.brand[50], border: `1px solid ${T.brand[100]}`, color: T.brand[600], display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="target" size={18} /></div>
              <div style={{ fontWeight: font.weight.semibold, color: light.text, fontSize: font.size.base, marginBottom: '4px', letterSpacing: '-0.01em' }}>Which design should the page match?</div>
              <div style={{ fontSize: font.size.sm, color: light.muted, lineHeight: 1.5 }}>
                {figmaConnected
                  ? 'Paste the link to a Figma frame. You will then click the matching part of the page.'
                  : 'Once the project has its Figma file, paste the link to a frame here.'}
              </div>
              {figmaConnected && (
                <div style={{ marginTop: '14px' }}>
                  <AddNodeInline onSelectNode={onSelectNode} />
                </div>
              )}
            </div>
          )}

          {/* Child nodes */}
          {(childLoading || (childMatches && childMatches.length > 0)) && (
            <ChildrenAccordion
              matches={childMatches}
              stats={childStats}
              loading={childLoading}
              images={childImages}
              comparisonResults={comparisonResults}
              onStartPick={onChildStartPick}
              onScrollTo={onScrollToElement}
              onDeleteChild={onDeleteChild}
            />
          )}

          {/* Figma preview */}
          {figmaBrowserState && figmaBrowserState.total > 0 && (
            <div style={{ borderTop: `1px solid ${light.border}` }}>
              <FigmaCarousel browserState={figmaBrowserState} onNavigate={() => {}} onGoToIndex={() => {}} onRetry={() => {}} />
            </div>
          )}

          {/* Comparison result */}
          {comparisonResult && (
            <div style={{ borderTop: `1px solid ${light.border}` }}>
              <ComparisonTable result={comparisonResult} />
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
                Match a Figma design to a part of the page, or use “Add check”, then “Spacing or padding” on the toolbar.
              </div>
            </div>
          ) : (
            <div>
              {checks.map(check => (
                <SavedCheckRow
                  key={check.checkKey}
                  check={check}
                  comparison={check.kind === 'visual' ? comparisonResults?.[check.data?.figmaNodeId] : null}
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
        <span style={{ fontSize: font.size.xs, color: light.muted, ...tabular }}>
          {Object.keys(mappedElements || {}).length} matched to the page
        </span>
      </div>
    </div>
  );
}

// One saved check: kind, readable name, what it expects, whether the backend has it.
function SavedCheckRow({ check, comparison, onDelete }) {
  const d = check.data || {};
  const isDesign = check.kind === 'visual';
  const score = comparison?.matchScore;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', borderBottom: `1px solid ${light.border}` }}>
      <span style={{ ...badge(isDesign ? 'brand' : 'neutral'), flexShrink: 0 }}>{isDesign ? 'Design' : 'Spacing'}</span>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: font.size.md, fontWeight: font.weight.medium, color: light.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={check.label}>
          {check.label}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px', flexWrap: 'wrap' }}>
          {isDesign ? (
            <code style={{ fontSize: '10.5px', fontFamily: monoStack, color: light.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '220px' }} title={d.elementSelector}>
              {d.elementSelector}
            </code>
          ) : (
            <>
              {d.expectedH != null && <span style={{ fontSize: '10.5px', fontFamily: monoStack, fontWeight: font.weight.semibold, color: T.brand[700] }}>H {d.expectedH}px</span>}
              {d.expectedV != null && <span style={{ fontSize: '10.5px', fontFamily: monoStack, fontWeight: font.weight.semibold, color: T.brand[700] }}>V {d.expectedV}px</span>}
              <span style={{ fontSize: '10.5px', fontFamily: monoStack, color: light.subtle }}>±{d.tolerance ?? 4}px</span>
            </>
          )}
        </div>
      </div>

      {score != null && (
        <span style={{ ...badge(scoreTone(score)), flexShrink: 0 }} title="Live match against the page right now; the run result is the verdict">
          {score}%
        </span>
      )}

      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: font.size.xs, fontWeight: font.weight.medium, flexShrink: 0, color: check.id ? T.status.success.fg : light.muted }} title={check.id ? 'Stored in the recording' : 'Being sent to the recording'}>
        <span style={{ ...dot(check.id ? T.status.success.solid : T.neutral[300], 6), animation: check.id ? 'none' : 'qa-pulse 1.2s ease-in-out infinite' }} />
        {check.id ? 'Saved' : 'Saving…'}
      </span>

      <button data-no-drag onClick={onDelete} title="Remove this check from the recording" aria-label="Remove this check from the recording" style={{ ...lightBtn({ tone: 'ghost', size: 'sm' }), width: '24px', padding: 0, color: light.subtle }}
        onMouseEnter={(e) => { e.currentTarget.style.color = T.status.danger.fg; e.currentTarget.style.background = T.status.danger.bg; }}
        onMouseLeave={(e) => { e.currentTarget.style.color = light.subtle; e.currentTarget.style.background = 'transparent'; }}
      ><Icon name="close" size={12} /></button>
    </div>
  );
}

const btn = lightBtn();

// Accepts a Figma frame link or a bare node id ("1:60" / "1-60") and adds that node.
function AddNodeInline({ onSelectNode, compact = false }) {
  const [value, setValue] = useState('');
  const submit = () => {
    const raw = value.trim();
    if (!raw) return;
    const m = raw.match(/node-id=([^&]+)/);
    const id = (m ? decodeURIComponent(m[1]) : raw).replace('-', ':');
    onSelectNode(id);
    setValue('');
  };
  return (
    <div style={{ display: 'flex', gap: '6px', width: compact ? 'auto' : '100%' }}>
      <input
        data-no-drag
        value={value}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') submit(); }}
        placeholder={compact ? 'Link to a frame' : 'Paste the link to a Figma frame (in Figma: right-click the frame, Copy link)'}
        onFocus={e => { e.currentTarget.style.borderColor = T.brand[500]; e.currentTarget.style.boxShadow = focusRing(false); }}
        onBlur={e => { e.currentTarget.style.borderColor = light.borderStrong; e.currentTarget.style.boxShadow = 'none'; }}
        style={{
          ...input(), flex: 1, minWidth: 0, width: compact ? '150px' : undefined, height: compact ? '28px' : '32px', fontSize: font.size.sm,
        }}
      />
      <button data-no-drag onClick={submit} style={{ ...lightBtn({ primary: true }), height: compact ? '28px' : '32px' }}>
        Add
      </button>
    </div>
  );
}
