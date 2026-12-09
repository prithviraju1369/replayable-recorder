import { T, dot, font } from '../../design/ui.js';
// Not wired to any entry point (see CLAUDE.md); kept in the v2 look: coloured dot plus word.
export default function StatusBadge({ status }) {
  const styles = {
    recording: { dot: T.status.recording, text: T.status.danger.dark.fg, label: 'Recording', pulse: true },
    paused:    { dot: T.status.warning.solid, text: T.status.warning.dark.fg, label: 'Paused', pulse: false },
    inspecting:{ dot: T.brand[500], text: T.brandDark[700], label: 'Inspecting', pulse: false },
    measuring: { dot: T.brand[600], text: T.brandDark[700], label: 'Measuring', pulse: false },
  };
  const s = styles[status] || styles.recording;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: font.size.xs, fontWeight: font.weight.semibold, color: s.text }}>
      <span style={{ ...dot(s.dot, 6), animation: s.pulse ? 'qa-rec-pulse 1.6s ease-in-out infinite' : 'none' }} />
      {s.label}
    </span>
  );
}
