import { useState } from 'react';
import ComparisonTable from './ComparisonTable';
import { T, light, lightBtn, badge, dot, eyebrow, monoStack, font, radius, transition, scoreTone, tabular } from '../../design/ui.js';
import Icon from './Icons.jsx';

const TYPE_LABELS = {
  TEXT: 'T', FRAME: 'F', IMAGE: 'I', VECTOR: 'V', ELLIPSE: 'E',
  RECTANGLE: 'R', GROUP: 'G', COMPONENT: 'C', INSTANCE: 'I',
  LINE: 'L', STAR: 'S', BOOLEAN_OPERATION: 'B',
};

function ChildItem({ child, imageUrl, comparison, onStartPick, onScrollTo, onDelete }) {
  const [expanded, setExpanded] = useState(false);
  const typeLabel = TYPE_LABELS[child.figmaType] || '·';
  const score = comparison?.matchScore;

  return (
    <div style={{ borderBottom: `1px solid ${light.border}` }}>
      <div
        onClick={() => setExpanded(!expanded)}
        style={{
          padding: '8px 12px', cursor: 'pointer',
          display: 'flex', alignItems: 'center', gap: '8px',
          background: light.bg,
        }}
      >
        <span aria-hidden="true" style={{
          color: light.subtle, display: 'flex',
          transform: expanded ? 'rotate(90deg)' : 'none',
          transition: transition('transform'), flexShrink: 0,
        }}><Icon name="chevronRight" size={12} /></span>

        {/* Type chip */}
        <span style={{
          width: '18px', height: '18px', borderRadius: '5px',
          background: light.raised, color: light.muted, border: `1px solid ${light.border}`,
          fontSize: '9px', fontWeight: font.weight.bold, fontFamily: monoStack,
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>{typeLabel}</span>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: font.size.sm, fontWeight: font.weight.medium, color: light.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {child.figmaName}
          </div>
          <div style={{ fontSize: '10px', color: light.subtle, fontFamily: monoStack }}>{child.figmaId}</div>
        </div>

        {score != null && (
          <span style={{ ...badge(scoreTone(score)), flexShrink: 0 }}>{score}%</span>
        )}

        {child.matched ? (
          <span style={dot(T.status.success.solid, 6)} title="Matched to a part of the page" aria-label="Matched to a part of the page" />
        ) : (
          <button data-no-drag onClick={(e) => { e.stopPropagation(); onStartPick(child.figmaId); }}
            style={miniBtn}>Pick</button>
        )}

        <button data-no-drag onClick={(e) => { e.stopPropagation(); onDelete(child.figmaId); }}
          title="Remove" aria-label="Remove"
          style={{ ...lightBtn({ tone: 'ghost', size: 'sm' }), width: '22px', height: '22px', padding: 0, color: light.subtle }}
          onMouseEnter={(e) => { e.currentTarget.style.color = T.status.danger.fg; e.currentTarget.style.background = T.status.danger.bg; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = light.subtle; e.currentTarget.style.background = 'transparent'; }}
        ><Icon name="close" size={11} /></button>
      </div>

      {expanded && (
        <div style={{ padding: '6px 12px 12px 48px', background: light.bg }}>
          {imageUrl && (
            <div style={{ marginBottom: '8px', borderRadius: radius.md, overflow: 'hidden', border: `1px solid ${light.border}`, background: light.raised, textAlign: 'center', padding: '8px' }}>
              <img src={imageUrl} alt={child.figmaName} style={{ maxWidth: '100%', maxHeight: '100px', objectFit: 'contain', borderRadius: '3px' }} />
              <div style={{ fontSize: '10px', color: light.subtle, marginTop: '4px' }}>Figma design</div>
            </div>
          )}

          {child.figmaText && (
            <div style={{ marginBottom: '6px', fontSize: font.size.sm, color: light.muted }}>
              "{child.figmaText}"
            </div>
          )}

          {child.matched && (
            <>
              <div style={{ padding: '8px 10px', background: light.raised, borderRadius: radius.md, border: `1px solid ${light.border}`, marginBottom: '6px' }}>
                <div style={{ fontSize: '10px', color: light.muted, fontWeight: font.weight.semibold, marginBottom: '2px', fontFamily: monoStack }}>
                  DOM &lt;{child.tagName}&gt;
                </div>
                <code style={{ fontSize: '10.5px', color: light.text, wordBreak: 'break-all', fontFamily: monoStack }}>{child.selector}</code>
                {child.textContent && (
                  <div style={{ fontSize: '10.5px', color: light.muted, marginTop: '2px' }}>"{child.textContent}"</div>
                )}
              </div>
              <div style={{ display: 'flex', gap: '5px' }}>
                <button data-no-drag onClick={() => onScrollTo?.(child.selector)} style={miniBtn}>Scroll to</button>
                <button data-no-drag onClick={() => onStartPick(child.figmaId)} style={miniBtn}>Remap</button>
              </div>
            </>
          )}

          {!child.matched && (
            <button data-no-drag onClick={() => onStartPick(child.figmaId)} style={{ ...lightBtn({ primary: true }), width: '100%' }}>Click its part on the page</button>
          )}

          {comparison && (
            <div style={{ marginTop: '8px', border: `1px solid ${light.border}`, borderRadius: radius.md, overflow: 'hidden' }}>
              <ComparisonTable result={comparison} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const miniBtn = lightBtn({ size: 'sm' });

export default function ChildrenAccordion({ matches, stats, loading, images, comparisonResults, onStartPick, onScrollTo, onDeleteChild }) {
  const [collapsed, setCollapsed] = useState(false);

  if (loading) {
    return (
      <div style={{ padding: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', borderTop: `1px solid ${light.border}`, background: light.raised }}>
        <span aria-hidden="true" style={{ width: '12px', height: '12px', borderRadius: '50%', border: `2px solid ${T.brand[200]}`, borderTopColor: T.brand[600], animation: 'qa-spin 0.8s linear infinite' }} />
        <div style={{ fontSize: font.size.sm, fontWeight: font.weight.medium, color: light.muted }}>
          Fetching child nodes…
        </div>
      </div>
    );
  }

  if (!matches || matches.length === 0) return null;

  const matched = matches.filter(m => m.matched);
  const unmatched = matches.filter(m => !m.matched);

  return (
    <div style={{ borderTop: `1px solid ${light.border}` }}>
      {/* Header */}
      <div
        onClick={() => setCollapsed(!collapsed)}
        style={{
          padding: '0 12px', height: '32px', cursor: 'pointer', background: light.raised,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          borderBottom: collapsed ? 'none' : `1px solid ${light.border}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={eyebrow(false)}>Parts inside this design</span>
          <span style={{ ...badge('neutral'), height: '16px', borderRadius: '999px' }}>{matched.length}/{matches.length}</span>
        </div>
        <span aria-hidden="true" style={{
          color: light.subtle, display: 'flex',
          transform: collapsed ? 'rotate(-90deg)' : 'none', transition: transition('transform'),
        }}><Icon name="chevronDown" size={12} /></span>
      </div>

      {!collapsed && (
        <div style={{ maxHeight: '360px', overflowY: 'auto' }}>
          {matched.map(child => (
            <ChildItem key={child.figmaId} child={child} imageUrl={images?.[child.figmaId]} comparison={comparisonResults?.[child.figmaId]} onStartPick={onStartPick} onScrollTo={onScrollTo} onDelete={onDeleteChild} />
          ))}
          {unmatched.length > 0 && matched.length > 0 && (
            <div style={{ padding: '0 12px', height: '26px', display: 'flex', alignItems: 'center', gap: '6px', background: T.status.warning.bg, borderBottom: `1px solid ${T.status.warning.border}`, fontSize: font.size.xs, fontWeight: font.weight.semibold, color: T.status.warning.fg }}>
              Needs mapping ({unmatched.length})
            </div>
          )}
          {unmatched.map(child => (
            <ChildItem key={child.figmaId} child={child} imageUrl={images?.[child.figmaId]} comparison={comparisonResults?.[child.figmaId]} onStartPick={onStartPick} onScrollTo={onScrollTo} onDelete={onDeleteChild} />
          ))}
        </div>
      )}
    </div>
  );
}
