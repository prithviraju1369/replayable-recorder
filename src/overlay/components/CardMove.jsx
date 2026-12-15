import { useState } from 'react';
import { chrome } from '../../design/ui.js';
import { cardMoveBar } from './cardKit.js';

// The top of every small card: a thin handle (it was a 22-pixel bar with the word "Move" on
// every card: the owner, 2026-12-15, "some layers are unnecessary"; its tooltip says what it does). A card can lie on something the person
// wants to click next (a page packed with buttons has no free place for it); the bar says
// that it can be dragged out of the way, which the bare title of the card did not (third
// review round, 2026-12-07). `drag`: what useCardPlace hands back for the handle.
export default function CardMove({ drag }) {
  const [hover, setHover] = useState(false);
  return (
    <div {...drag} data-testid="card-move" role="button" aria-label="Move this card: drag it" title="Drag to move this card out of the way. It stays where you put it."
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{ ...cardMoveBar, ...drag.style, color: hover ? chrome.text : chrome.muted, background: hover ? chrome.hover : cardMoveBar.background }}>
      <span aria-hidden="true" style={{ width: '28px', height: '3px', borderRadius: '2px', background: 'currentColor', opacity: hover ? 0.9 : 0.45 }} />
    </div>
  );
}
