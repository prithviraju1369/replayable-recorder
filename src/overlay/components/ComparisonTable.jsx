import { T, light, badge, eyebrow, monoStack, font, tabular } from '../../design/ui.js';
export default function ComparisonTable({ result }) {
  if (!result || !result.results || result.results.length === 0) return null;

  const { matchScore, results, matched, total } = result;
  const tone = matchScore >= 75 ? 'success' : matchScore >= 50 ? 'warning' : 'danger';
  const scoreColor = T.status[tone].solid;

  return (
    <div style={{ padding: '10px 12px' }}>
      {/* Score row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
        <span style={{ fontSize: font.size.sm, fontWeight: font.weight.semibold, color: light.text }}>Property match</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: font.size.xs, color: light.muted, ...tabular }}>{matched}/{total}</span>
          <span style={{ ...badge(tone), fontSize: font.size.xs, height: '20px' }}>{matchScore}%</span>
        </div>
      </div>

      {/* Progress bar */}
      <div style={{ height: '4px', background: light.hover, borderRadius: '999px', marginBottom: '10px', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${matchScore}%`, background: scoreColor, borderRadius: '999px', transition: 'width 0.3s cubic-bezier(0.2, 0, 0, 1)' }} />
      </div>

      {/* Table */}
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: font.size.xs, border: `1px solid ${light.border}`, borderRadius: '8px' }}>
        <thead>
          <tr>
            <th style={th}>Property</th>
            <th style={th}>Figma</th>
            <th style={th}>Actual</th>
            <th style={{ ...th, textAlign: 'center', width: '32px' }}></th>
          </tr>
        </thead>
        <tbody>
          {results.map((r, i) => (
            <tr key={i} style={{ background: r.match ? light.bg : T.status.danger.bg, borderBottom: `1px solid ${light.border}` }}>
              <td style={{ ...td, fontWeight: font.weight.medium, color: light.text }}>{r.property}</td>
              <td style={{ ...td, fontFamily: monoStack, fontSize: '10.5px', color: light.muted, wordBreak: 'break-all' }}>{fmt(r, 'figma')}</td>
              <td style={{ ...td, fontFamily: monoStack, fontSize: '10.5px', color: r.match ? light.muted : T.status.danger.fg, wordBreak: 'break-all' }}>{fmt(r, 'web')}</td>
              <td style={{ ...td, textAlign: 'center' }}>
                <span style={{ fontSize: font.size.xs, fontWeight: font.weight.bold, color: r.match ? T.status.success.solid : T.status.danger.solid }}>
                  {r.match ? '✓' : '✗'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function fmt(result, source) {
  const val = source === 'figma' ? (result.figmaFormatted || result.figma) : (result.webFormatted || result.web);
  if (val == null) return '—';
  if (typeof val === 'number') return String(Math.round(val * 100) / 100);
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

const th = {
  ...eyebrow(false), textAlign: 'left', padding: '6px 8px', fontSize: '9.5px',
  background: light.raised, borderBottom: `1px solid ${light.border}`,
};

const td = { padding: '6px 8px', color: light.text, verticalAlign: 'top' };
