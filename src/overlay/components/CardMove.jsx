import { useState } from 'react';
import { chrome } from '../../design/ui.js';
import Icon from './Icons.jsx';
import { cardMoveBar } from './cardKit.js';

// The top of every small card: a grip and "Move". A card can lie on something the person
// wants to click next (a page packed with buttons has no free place for it); the bar says
// that it can be dragged out of the way, which the bare title of the card did not (third
// review round, 2026-12-07). `drag`: what useCardPlace hands back for the handle.
export default function CardMove({ drag }) {
  const [hover, setHover] = useState(false);
  return (
    <div {...drag} data-testid="card-move" role="button" aria-label="Move this card: drag it" title="Drag to move this card out of the way. It stays where you put it."
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{ ...cardMoveBar, ...drag.style, color: hover ? chrome.text : chrome.muted, background: hover ? chrome.hover : cardMoveBar.background }}>
      <Icon name="grip" size={12} style={{ transform: 'rotate(90deg)' }} />
      <span>Move</span>
    </div>
  );
}
