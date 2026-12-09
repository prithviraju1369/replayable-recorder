import { useState } from 'react';
import ComparisonTable from './ComparisonTable';
import { T, light, lightBtn, badge, dot, monoStack, font, radius, transition, scoreTone } from '../../design/ui.js';
import Icon from './Icons.jsx';

export default function NodeAccordion({
  nodes, mappedElements, activeNodeId, comparisonResults,
  onSelectNode, onStartElementPick, onRemoveMapping, onDeleteNode,
}) {
  const [expandedIds, setExpandedIds] = useState(new Set());

  const toggle = (id) => setExpandedIds(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  return (
    <div>
      {nodes.map((node) => {
        const expanded = expandedIds.has(node.id);
        const mapping = mappedElements?.[node.id];
        const isActive = node.id === activeNodeId;
        const isMapped = !!mapping;
        const comparison = comparisonResults?.[node.id];
        const score = comparison?.matchScore;


        return (
          <div key={node.id} style={{
            borderBottom: `1px solid ${light.border}`,
            background: isActive ? T.brand[50] : light.bg,
            boxShadow: isActive ? `inset 2px 0 0 ${T.brand[600]}` : 'none',
          }}>
            {/* Row */}
            <div
              onClick={() => { toggle(node.id); onSelectNode(node.id); }}
              style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 12px', cursor: 'pointer' }}
            >
              <span aria-hidden="true" style={{
                color: light.subtle, display: 'flex',
                transform: expanded ? 'rotate(90deg)' : 'none',
                transition: transition('transform'), flexShrink: 0,
              }}><Icon name="chevronRight" size={12} /></span>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: font.size.md, fontWeight: font.weight.medium, color: light.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {node.name || node.id}
                </div>
                <div style={{ fontSize: '10.5px', color: light.subtle, fontFamily: monoStack, marginTop: '1px' }}>
                  {node.type} · {node.id}
                </div>
              </div>

              {score != null && (
                <span style={{ ...badge(scoreTone(score)), flexShrink: 0 }}>{score}%</span>
              )}

              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: font.size.xs, fontWeight: font.weight.medium, color: isMapped ? light.text : light.subtle, flexShrink: 0 }}>
                <span style={isMapped ? dot(T.status.success.solid, 6) : { ...dot('transparent', 6), boxShadow: `inset 0 0 0 1px ${T.neutral[400]}` }} />
                {isMapped ? 'mapped' : 'unmapped'}
              </span>

              <button data-no-drag onClick={(e) => { e.stopPropagation(); onStartElementPick(node.id); }}
                style={actionBtn}>Pick</button>

              <button data-no-drag onClick={(e) => { e.stopPropagation(); onDeleteNode(node.id); }}
                style={{ ...lightBtn({ tone: 'ghost', size: 'sm' }), width: '24px', padding: 0, color: light.subtle }}
                onMouseEnter={(e) => { e.currentTarget.style.color = T.status.danger.fg; e.currentTarget.style.background = T.status.danger.bg; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = light.subtle; e.currentTarget.style.background = 'transparent'; }}
                title="Remove" aria-label="Remove"><Icon name="close" size={12} /></button>
            </div>

            {/* Expanded */}
            {expanded && (
              <div style={{ padding: '0 12px 12px 32px' }}>
                {isMapped && (
                  <div style={{
                    padding: '8px 10px', background: light.raised, borderRadius: radius.md,
                    border: `1px solid ${light.border}`, marginBottom: '8px', gap: '8px',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  }}>
                    <div>
                      <div style={{ fontSize: '10px', color: light.muted, fontWeight: font.weight.semibold, marginBottom: '2px' }}>Matched to</div>
                      <code style={{ fontSize: '10.5px', color: light.text, fontFamily: monoStack, wordBreak: 'break-all' }}>{mapping.selector || mapping.tagName}</code>
                    </div>
                    <button data-no-drag onClick={(e) => { e.stopPropagation(); onRemoveMapping(node.id); }}
                      title="Take this match away" aria-label="Take this match away" style={{ ...lightBtn({ tone: 'ghost', size: 'sm' }), width: '22px', height: '22px', padding: 0 }}><Icon name="close" size={11} /></button>
                  </div>
                )}
                {comparison && <ComparisonTable result={comparison} />}
                {!isMapped && !comparison && (
                  <p style={{ fontSize: font.size.sm, color: light.muted, margin: '4px 0' }}>
                    Click "Pick" to select an element on the page.
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const actionBtn = lightBtn({ size: 'sm' });
