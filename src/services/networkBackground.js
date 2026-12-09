// Which of the messages a page sends are "background": not what the person is testing.
//
// A shop's page talks to its own site (sign in, the products, the order) and, all the
// time, to other companies: visitor counting, advertising, error reporting, fonts. The
// list "What the page sent or received" used to show all of it, so on the practice shop a
// person saw six lines of a crash reporter and not one line about an order (usability
// review, 2026-12-06). Background messages are hidden by default behind one line; a
// check a person adds on one of them anyway is marked (`spec.background`), because such
// a message is often not sent from another computer (an ad blocker, a cloud address the
// tracker refuses), and the run should say so instead of blaming the page.
//
// Pure: no chrome.*, no DOM.

// Hosts and paths of well-known background services: visitor counting and advertising,
// error and performance reporting, fonts, chat and consent widgets.
const KNOWN = [
  /(^|\.)google-analytics\.com$/i, /(^|\.)googletagmanager\.com$/i, /(^|\.)analytics\.google\.com$/i, /(^|\.)doubleclick\.net$/i, /(^|\.)googlesyndication\.com$/i, /(^|\.)googleadservices\.com$/i,
  /(^|\.)facebook\.(com|net)$/i, /(^|\.)connect\.facebook\.net$/i, /(^|\.)hotjar\.(com|io)$/i, /(^|\.)segment\.(io|com)$/i, /(^|\.)amplitude\.com$/i, /(^|\.)mixpanel\.com$/i, /(^|\.)heap(analytics)?\.(io|com)$/i,
  /(^|\.)clarity\.ms$/i, /(^|\.)fullstory\.com$/i, /(^|\.)logrocket\.(com|io)$/i, /(^|\.)mouseflow\.com$/i, /(^|\.)optimizely\.com$/i, /(^|\.)plausible\.io$/i, /(^|\.)posthog\.com$/i, /(^|\.)matomo\.cloud$/i,
  /(^|\.)sentry\.io$/i, /(^|\.)backtrace\.io$/i, /(^|\.)bugsnag\.com$/i, /(^|\.)rollbar\.com$/i, /(^|\.)datadoghq\.(com|eu)$/i, /(^|\.)newrelic\.com$/i, /(^|\.)nr-data\.net$/i, /(^|\.)honeybadger\.io$/i, /(^|\.)raygun\.(com|io)$/i,
  /(^|\.)fonts\.googleapis\.com$/i, /(^|\.)fonts\.gstatic\.com$/i, /(^|\.)use\.typekit\.net$/i, /(^|\.)fontawesome\.com$/i,
  /(^|\.)intercom\.io$/i, /(^|\.)intercomcdn\.com$/i, /(^|\.)zendesk\.com$/i, /(^|\.)zdassets\.com$/i, /(^|\.)crisp\.chat$/i, /(^|\.)cookiebot\.com$/i, /(^|\.)onetrust\.com$/i, /(^|\.)cookielaw\.org$/i,
  /(^|\.)linkedin\.com$/i, /(^|\.)licdn\.com$/i, /(^|\.)twitter\.com$/i, /(^|\.)tiktok\.com$/i, /(^|\.)bing\.com$/i, /(^|\.)criteo\.(com|net)$/i, /(^|\.)adnxs\.com$/i, /(^|\.)taboola\.com$/i, /(^|\.)outbrain\.com$/i,
];
// A site's own address that is plainly reporting, not doing (first-party analytics).
const KNOWN_PATHS = [/\/(collect|beacon|telemetry|rum|pageview|track(ing)?)(\/|$|\?)/i, /\/(analytics|metrics|log(s|ging)?)\/(collect|events?|submit)/i, /\.woff2?(\?|$)/i, /\.(ttf|otf|eot)(\?|$)/i];

// Endings that are two labels long ("co.uk"): the site is the label before them.
const TWO_PART = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.in', 'co.jp', 'co.kr', 'com.br', 'com.mx', 'com.tr', 'com.sg', 'com.hk', 'co.za', 'com.cn', 'com.ar']);

export function hostOf(url) {
  try { return new URL(String(url || '')).hostname.toLowerCase(); } catch { return ''; }
}
// "www.saucedemo.com" → "saucedemo.com"; "api.shop.co.uk" → "shop.co.uk"; an IP address
// or "localhost" is itself.
export function siteOf(url) {
  const host = /^[a-z][a-z0-9+.-]*:/i.test(String(url || '')) ? hostOf(url) : String(url || '').toLowerCase();
  if (!host || /^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) return host;
  const parts = host.split('.');
  const last2 = parts.slice(-2).join('.');
  return TWO_PART.has(last2) && parts.length >= 3 ? parts.slice(-3).join('.') : last2;
}

// → null for a message of the tested site itself, otherwise
//   { kind: 'tracking' | 'other-site', host, other }.
// `other`: the message goes to another site than the one being tested (a site's own
// reporting address is background too, and is not another site).
// `pageUrl`: the page being tested when the message was sent.
export function backgroundOf(event = {}, pageUrl = '') {
  const url = String(event.url || '');
  const host = hostOf(url);
  if (!host) return null;
  const page = siteOf(event.pageUrl || pageUrl);
  const other = !!page && siteOf(host) !== page;
  if (KNOWN.some(re => re.test(host))) return { kind: 'tracking', host, other };
  if (other) return { kind: 'other-site', host, other: true };
  let path = '';
  try { const u = new URL(url); path = u.pathname + u.search; } catch { path = ''; }
  if (event.kind === 'beacon' || KNOWN_PATHS.some(re => re.test(path))) return { kind: 'tracking', host, other: false };
  return null;
}
export function isBackground(event, pageUrl) { return backgroundOf(event, pageUrl) != null; }

// A background line of the list leads with where it went, in words: "A message to
// events.backtrace.io", "A file from fonts.googleapis.com". The words taken from its
// address ("Sent “unique events submit”", "Asked for “css2”") meant nothing to anyone
// (second review, 2026-12-07).
export function backgroundLine(event = {}, bg = null) {
  if (!bg || !bg.host) return '';
  if (event.kind === 'websocket') return `A live message ${event.direction === 'sent' ? 'to' : 'from'} ${bg.host}`;
  const method = String(event.kind === 'beacon' ? 'POST' : event.method || 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD' ? `A file from ${bg.host}` : `A message to ${bg.host}`;
}
// How a background message ended. A counting service that says no has not found the
// person "not signed in": it refused the message.
export function backgroundAnswer(status, words) {
  const n = Number(status);
  return n >= 400 && n < 500 ? 'Refused' : words;
}

// "12 background messages to other sites are hidden."
export function hiddenLine(n) {
  return `${n} background ${n === 1 ? 'message' : 'messages'} to other sites ${n === 1 ? 'is' : 'are'} hidden.`;
}
// What the check dialog and the toast say when a person checks one anyway.
export function backgroundNote(bg) {
  if (!bg) return '';
  return bg.kind === 'other-site'
    ? `This goes to another site (${bg.host}), not the one you are testing. It may not happen on another computer or in the cloud, so this check can fail there.`
    : `This is background traffic (${bg.host}: counting visitors, reporting errors or loading fonts). It may not happen on another computer or in the cloud, so this check can fail there.`;
}
