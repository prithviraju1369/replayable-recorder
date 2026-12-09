// Style helpers for the in-page overlay. The overlay cannot rely on host-page CSS
// (it runs inside arbitrary sites), so every value is inlined from the shared tokens.
// Import `T` for raw tokens and the helpers for the common shapes.
//
// Design language v2 (shared/design/README.md): zinc neutrals, one violet brand colour for
// the primary action / current place / focus, status colours only for status, 1px
// hairlines for structure and soft layered shadows only on things that float.
import tokens from './tokens.js';

export const T = tokens;
export const brand = tokens.brand;
export const neutral = tokens.neutral;
export const status = tokens.status;
export const font = tokens.font;
export const radius = tokens.radius;
export const shadow = tokens.shadow;
export const zIndex = tokens.zIndex;
const brandDark = tokens.brandDark || {};
const accent = tokens.accent || {};
const surface = tokens.surface || {};

// Translucent tints derived from token hues (no raw rgba in components).
export function alpha(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// The two overlay surfaces: a dark chrome (toolbar, menus, network panel) and light cards
// (inspector). The dark one is the dashboard's dark theme: near-black canvas, cards one step
// lighter, white hairlines at low opacity.
const dark = surface.dark || {};
const lite = surface.light || {};
export const chrome = {
  bg: dark.card || neutral[900],
  raised: dark.raised || neutral[800],
  border: alpha(neutral[0], 0.08),        // hairline between rows and groups
  borderStrong: alpha(neutral[0], 0.14),  // control outlines
  text: dark.text || neutral[100],
  muted: dark.textMuted || neutral[400],
  subtle: dark.textSubtle || neutral[500],
  deep: neutral[950],                     // wells: inputs, code, detail panes
  hover: alpha(neutral[0], 0.06),
  pressed: alpha(neutral[0], 0.1),
  glass: alpha(neutral[950], 0.86),       // the floating toolbar (with a backdrop blur)
  accent: brandDark[600] || brand[500],   // brand on dark surfaces
  accentHover: accent.dark?.hover || brand[400],
  accentSoft: alpha(brand[500], 0.18),
  accentText: brandDark[700] || brand[300],
  shadow: shadow.overlay,
};
export const light = {
  bg: lite.card || neutral[0], raised: lite.raised || neutral[50], canvas: lite.bg || neutral[50],
  border: lite.border || neutral[200], borderStrong: lite.borderStrong || neutral[300],
  text: lite.text || neutral[900], muted: lite.textMuted || neutral[500], subtle: lite.textSubtle || neutral[400],
  hover: neutral[100],
};

// Inter is registered in the page under its own family name by the content script
// (`loadOverlayFont`), so the overlay never picks up a host page's own "Inter" and the
// host page never picks up ours. Without it the system stack is used.
export const OVERLAY_FONT_FAMILY = 'Replayable Inter';
export const fontStack = `"${OVERLAY_FONT_FAMILY}", ${font.sans}`;
export const monoStack = font.mono;
// Inter's alternates the design language asks for, and tabular figures for counts.
export const fontFeatures = '"cv11", "ss01"';
export const tabular = { fontVariantNumeric: 'tabular-nums' };
export const ease = 'cubic-bezier(0.2, 0, 0, 1)';
export const transition = (props = 'background-color, color, border-color, box-shadow, opacity') => props.split(',').map(p => `${p.trim()} 140ms ${ease}`).join(', ');

// The root of every floating overlay surface: font, smoothing, base size.
export const baseText = {
  fontFamily: fontStack, fontFeatureSettings: fontFeatures, WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale',
  fontSize: font.size.md, lineHeight: font.leading.normal, letterSpacing: 0, textTransform: 'none', textAlign: 'left',
};

// A dark floating panel (network panel, menus, the check prompt).
export function darkSurface({ r = radius.lg } = {}) {
  return { ...baseText, background: chrome.bg, color: chrome.text, border: `1px solid ${chrome.borderStrong}`, borderRadius: r, boxShadow: chrome.shadow };
}
// A light floating panel (inspector).
export function lightSurface({ r = radius.lg } = {}) {
  return { ...baseText, background: light.bg, color: light.text, border: `1px solid ${light.border}`, borderRadius: r, boxShadow: shadow.lg };
}

// Buttons on the dark chrome. `active`: a toggled tool (brand-tinted); `tone` only for
// status meaning.
export function chromeBtn({ active = false, tone = 'brand', danger = false, solid = false } = {}) {
  const activeColor = tone === 'danger' ? status.danger.solid : tone === 'success' ? status.success.solid : tone === 'warning' ? status.warning.solid : tone === 'info' ? status.info.solid : chrome.accent;
  return {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
    background: solid ? activeColor : active ? chrome.accentSoft : 'transparent',
    border: '1px solid transparent',
    color: solid ? neutral[0] : active ? chrome.accentText : danger ? status.danger.dark?.fg || status.danger.solid : chrome.muted,
    cursor: 'pointer', fontSize: font.size.sm, fontWeight: font.weight.medium,
    padding: '0 10px', height: '28px', borderRadius: radius.md, lineHeight: 1, whiteSpace: 'nowrap',
    fontFamily: fontStack, fontFeatureSettings: fontFeatures, transition: transition(),
  };
}
// A square icon-only button on the dark chrome.
export function chromeIconBtn({ active = false, size = 28 } = {}) {
  return { ...chromeBtn({ active }), width: `${size}px`, height: `${size}px`, padding: 0, flexShrink: 0 };
}

// Buttons on light cards
export function lightBtn({ primary = false, tone = null, size = 'md' } = {}) {
  const base = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
    padding: size === 'sm' ? '0 8px' : '0 12px', height: size === 'sm' ? '24px' : '30px', borderRadius: size === 'sm' ? radius.sm : radius.md,
    fontSize: size === 'sm' ? font.size.xs : font.size.sm, fontWeight: font.weight.medium,
    cursor: 'pointer', fontFamily: fontStack, lineHeight: 1, flexShrink: 0, whiteSpace: 'nowrap',
    border: `1px solid ${light.borderStrong}`, background: light.bg, color: neutral[800],
    boxShadow: shadow.sm, transition: transition(),
  };
  if (primary) return { ...base, background: brand[600], color: neutral[0], border: `1px solid ${brand[600]}`, fontWeight: font.weight.semibold, boxShadow: `inset 0 1px 0 ${alpha(neutral[0], 0.14)}, ${shadow.sm}` };
  if (tone === 'danger') return { ...base, color: status.danger.fg, borderColor: status.danger.border };
  if (tone === 'brand') return { ...base, color: brand[700], borderColor: brand[200], background: brand[50] };
  if (tone === 'ghost') return { ...base, border: '1px solid transparent', background: 'transparent', boxShadow: 'none', color: light.muted };
  return base;
}

export function input({ dark: onDark = false, mono = false } = {}) {
  return onDark
    ? { background: chrome.deep, border: `1px solid ${chrome.borderStrong}`, color: chrome.text, borderRadius: radius.md, padding: '0 10px', height: '30px', fontSize: font.size.sm, outline: 'none', fontFamily: mono ? monoStack : fontStack, boxSizing: 'border-box', transition: transition() }
    : { background: light.bg, border: `1px solid ${light.borderStrong}`, color: light.text, borderRadius: radius.md, padding: '0 10px', height: '30px', fontSize: font.size.sm, outline: 'none', fontFamily: mono ? monoStack : fontStack, boxSizing: 'border-box', transition: transition() };
}
// Focus ring for inputs (applied on focus by the components that want it).
export const focusRing = (onDark = false) => `0 0 0 3px ${alpha(brand[500], onDark ? 0.4 : 0.28)}`;

export function badge(tone = 'neutral') {
  const map = {
    neutral: { bg: light.raised, fg: light.muted, border: light.border },
    brand: { bg: brand[50], fg: brand[700], border: brand[200] },
    success: { bg: status.success.bg, fg: status.success.fg, border: status.success.border },
    warning: { bg: status.warning.bg, fg: status.warning.fg, border: status.warning.border },
    danger: { bg: status.danger.bg, fg: status.danger.fg, border: status.danger.border },
    info: { bg: status.info.bg, fg: status.info.fg, border: status.info.border },
  }[tone] || { bg: light.raised, fg: light.muted, border: light.border };
  return { display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '0 6px', height: '18px', borderRadius: radius.sm, fontSize: '10px', fontWeight: font.weight.semibold, background: map.bg, color: map.fg, border: `1px solid ${map.border}`, whiteSpace: 'nowrap', lineHeight: 1, ...tabular };
}
// The same badge on the dark chrome: tinted fill, status-coloured text.
export function darkBadge(tone = 'neutral') {
  const c = tone === 'neutral' ? chrome.muted : tone === 'brand' ? chrome.accentText : status[tone]?.dark?.fg || status[tone]?.solid || chrome.muted;
  const bg = tone === 'neutral' ? chrome.hover : tone === 'brand' ? chrome.accentSoft : alpha(status[tone]?.solid || neutral[500], 0.16);
  return { display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '0 6px', height: '18px', borderRadius: radius.sm, fontSize: '10px', fontWeight: font.weight.semibold, background: bg, color: c, whiteSpace: 'nowrap', lineHeight: 1, ...tabular };
}

// A status dot (the design language's "coloured dot plus word").
export function dot(color, size = 6) {
  return { display: 'inline-block', width: `${size}px`, height: `${size}px`, borderRadius: '50%', background: color, flexShrink: 0 };
}

// Tiny uppercase eyebrow label, the one place all-caps is allowed.
export function eyebrow(onDark = false) {
  return { fontSize: '10px', fontWeight: font.weight.semibold, letterSpacing: '0.06em', textTransform: 'uppercase', color: onDark ? chrome.subtle : light.subtle };
}

export function scoreTone(score) {
  if (score == null) return 'neutral';
  return score >= 90 ? 'success' : score >= 70 ? 'warning' : 'danger';
}
