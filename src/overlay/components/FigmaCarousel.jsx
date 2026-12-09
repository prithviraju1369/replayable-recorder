import { useState, useEffect, useCallback } from 'react';
import { T, light, lightBtn, monoStack, font, radius, tabular } from '../../design/ui.js';
import Icon from './Icons.jsx';

export default function FigmaCarousel({ browserState, onNavigate, onGoToIndex, onRetry }) {
  if (!browserState || browserState.total === 0) return null;

  const { currentIndex, currentImage, isLoading, error, total, currentNodeId } = browserState;

  return (
    <div style={{ padding: '10px 12px' }}>
      {/* Counter */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <button onClick={() => onNavigate(-1)} disabled={currentIndex === 0} style={navBtn}>
          <Icon name="chevronRight" size={12} style={{ transform: 'rotate(180deg)' }} /> Prev
        </button>
        <span style={{ fontSize: font.size.xs, color: light.muted, fontFamily: monoStack, ...tabular }}>
          {currentIndex + 1} / {total}
        </span>
        <button onClick={() => onNavigate(1)} disabled={currentIndex >= total - 1} style={navBtn}>
          Next <Icon name="chevronRight" size={12} />
        </button>
      </div>

      {/* Node ID */}
      <div style={{ textAlign: 'center', marginBottom: '6px' }}>
        <span style={{ fontSize: '10.5px', color: light.subtle, fontFamily: monoStack }}>{currentNodeId}</span>
      </div>

      {/* Image / Loading / Error */}
      <div style={{ minHeight: '120px', display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${light.border}`, borderRadius: radius.md, overflow: 'hidden', backgroundColor: light.raised }}>
        {isLoading && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', padding: '20px' }}>
            <div style={{ width: '18px', height: '18px', border: `2px solid ${T.brand[100]}`, borderTopColor: T.brand[600], borderRadius: '50%', animation: 'qa-spin 0.8s linear infinite' }} />
            <span style={{ fontSize: font.size.xs, color: light.muted }}>Loading…</span>
          </div>
        )}
        {error && !isLoading && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px', padding: '16px' }}>
            <span style={{ fontSize: font.size.sm, color: T.status.danger.fg, textAlign: 'center' }}>{error}</span>
            <button onClick={() => onRetry(currentNodeId)} style={lightBtn({ size: 'sm', tone: 'brand' })}>Retry</button>
          </div>
        )}
        {currentImage && !isLoading && !error && (
          <img src={currentImage} alt="The Figma design"
            style={{ maxWidth: '100%', maxHeight: '180px', objectFit: 'contain' }} />
        )}
        {!currentImage && !isLoading && !error && (
          <span style={{ fontSize: font.size.xs, color: light.subtle, padding: '20px' }}>No image available</span>
        )}
      </div>

      {/* Dot navigation */}
      {total > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: '4px', marginTop: '8px', flexWrap: 'wrap' }}>
          {Array.from({ length: total }).map((_, i) => (
            <button key={i} onClick={() => onGoToIndex(i)}
              style={{
                width: i === currentIndex ? '16px' : '6px', height: '6px',
                borderRadius: '999px', border: 'none', cursor: 'pointer', padding: 0,
                backgroundColor: i === currentIndex ? T.brand[600] : T.neutral[300],
                transition: 'all 0.2s ease',
              }}
              title={`Design ${i + 1}`}
              aria-label={`Design ${i + 1}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const navBtn = lightBtn({ size: 'sm' });
