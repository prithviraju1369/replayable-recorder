import { tokens } from '../design/tokens.js';
const BadgeService = {
  setRecording() { chrome.action.setBadgeText({ text: 'REC' }); chrome.action.setBadgeBackgroundColor({ color: '#ef4444' }); },
  setPaused() { chrome.action.setBadgeText({ text: '||' }); chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' }); },
  // A short ✓ after the recorder was signed in (service worker clears it after a few seconds).
  setSignedIn() { chrome.action.setBadgeText({ text: '✓' }); chrome.action.setBadgeBackgroundColor({ color: tokens.status.success.fg }); },
  setIdle() { chrome.action.setBadgeText({ text: '' }); },
  setCount(count) { chrome.action.setBadgeText({ text: String(count) }); chrome.action.setBadgeBackgroundColor({ color: '#3b82f6' }); },
};
export default BadgeService;
