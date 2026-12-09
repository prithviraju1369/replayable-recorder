// Small line icons for the overlay (16 px grid, 1.6 stroke, currentColor), inlined so the
// overlay needs no image or font request on the host page. Decorative: every button that
// shows one carries its own accessible name.
const PATHS = {
  pause: <><rect x="4.5" y="3.5" width="2.5" height="9" rx="0.8" /><rect x="9" y="3.5" width="2.5" height="9" rx="0.8" /></>,
  play: <path d="M5 3.6v8.8a.6.6 0 0 0 .9.5l7-4.4a.6.6 0 0 0 0-1L5.9 3.1a.6.6 0 0 0-.9.5z" />,
  stop: <rect x="4" y="4" width="8" height="8" rx="1.6" />,
  undo: <><path d="M5.5 4 2.5 7l3 3" /><path d="M2.8 7H10a3.5 3.5 0 0 1 0 7H7" /></>,
  plus: <><path d="M8 3.5v9" /><path d="M3.5 8h9" /></>,
  chevronDown: <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />,
  chevronRight: <path d="m6.5 4.5 3.5 3.5-3.5 3.5" />,
  external: <><path d="M9 3h4v4" /><path d="M13 3 7.5 8.5" /><path d="M11.5 9.5v2.7a.8.8 0 0 1-.8.8H3.8a.8.8 0 0 1-.8-.8V5.3a.8.8 0 0 1 .8-.8h2.7" /></>,
  grip: <><circle cx="6" cy="4" r="0.9" /><circle cx="10" cy="4" r="0.9" /><circle cx="6" cy="8" r="0.9" /><circle cx="10" cy="8" r="0.9" /><circle cx="6" cy="12" r="0.9" /><circle cx="10" cy="12" r="0.9" /></>,
  close: <><path d="m4.5 4.5 7 7" /><path d="m11.5 4.5-7 7" /></>,
  search: <><circle cx="7" cy="7" r="4" /><path d="m10 10 3 3" /></>,
  accessibility: <><circle cx="8" cy="3.2" r="1.2" /><path d="M3.5 5.8 8 6.6l4.5-.8" /><path d="M8 6.6v3" /><path d="m5.8 13.5 2.2-3.9 2.2 3.9" /></>,
  ban: <><circle cx="8" cy="8" r="5" /><path d="m4.5 4.5 7 7" /></>,
  trash: <><path d="M3 4.5h10" /><path d="M6.5 4.5V3.3a.8.8 0 0 1 .8-.8h1.4a.8.8 0 0 1 .8.8v1.2" /><path d="M4.5 4.5l.6 8a.9.9 0 0 0 .9.8h4a.9.9 0 0 0 .9-.8l.6-8" /></>,
  check: <path d="m3.5 8.5 3 3 6-7" />,
  copy: <><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.4" /><path d="M10.5 5.5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v5.5a1 1 0 0 0 1 1h1.5" /></>,
  report: <><path d="M4 2.5h5l3 3v8a.5.5 0 0 1-.5.5h-7.5a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5z" /><path d="M9 2.5v3h3" /><path d="M6 9h4" /><path d="M6 11.5h4" /></>,
  target: <><circle cx="8" cy="8" r="5" /><circle cx="8" cy="8" r="1.6" /></>,
  network: <><path d="M2.5 8h2l1.5-4 2.5 8 1.5-4h3.5" /></>,
};

const FILLED = new Set(['pause', 'play', 'stop', 'grip']);

export default function Icon({ name, size = 14, style }) {
  const filled = FILLED.has(name);
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false"
      fill={filled ? 'currentColor' : 'none'} stroke={filled ? 'none' : 'currentColor'}
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
      style={{ display: 'block', flexShrink: 0, ...style }}>
      {PATHS[name] || null}
    </svg>
  );
}
