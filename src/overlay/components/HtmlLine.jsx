import React from 'react';
import { chrome } from '../../design/ui.js';
import { hintStyle } from './cardKit.js';

// Which HTML element was clicked, under its name on a card (recorder/htmlName.js). All of it, over two lines when it is
// long: cut to one line, a price and a name of the same shop both read `<div data-test="invent…`.
export default function HtmlLine({ html, label = 'HTML element' }) {
  if (!html) return null;
  return (
    <div data-testid="html-element" style={{ ...hintStyle, marginTop: '2px', overflowWrap: 'anywhere' }}>
      {label}: <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', color: chrome.text }}>{html}</span>
    </div>
  );
}
