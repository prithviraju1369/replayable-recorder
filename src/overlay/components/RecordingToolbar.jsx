import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { T, alpha, chrome, fontStack, fontFeatures, baseText, chromeBtn, chromeIconBtn, darkSurface, eyebrow, tabular, transition, radius, font } from '../../design/ui.js';
import Icon from './Icons.jsx';
import { stepsText } from '../../services/keptSteps.js';
import { CHECK_MENU, checkMenuFor } from './checkMenu.js';

// The recording toolbar: status, pause, undo, one "Add check" menu, stop.
// Every tool the extension has is reachable from the menu, described by what it checks
// (the entries and their order: checkMenu.js).
export { CHECK_MENU };

// One glyph per menu entry, so the list scans at a glance.
const MENU_GLYPH = { thing: 'target', page: '▣', 'element-visible': 'target', 'element-has': 'search', accessible: 'accessibility', 'text-visible': 'T', 'url-contains': '/', network: 'network', figma: 'F', spacing: '↔', remember: '=', list: '≡', 'page-health': '♥', 'looks-same': '▣' };

export default function RecordingToolbar({
  isPaused, actionCount, stepCount, stepTip, hasComparisons, syncError, syncReason, syncAuthError,
  activeCheckKind, isInspecting, isNetworkPanelOpen, figmaConnected,
  canUndo, saveState, canCopy, inserting,
  onPause, onResume, onStop, onUndo, onAddCheck, onExportReport, onOpenSession, onCopyLastStep,
  onHandlePointerDown, onHandleDoubleClick, onOpenGuide, onOwnEscape,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  // The menu opens upward when the toolbar was dragged so low that the menu would fall off
  // the window (its lower entries could not be reached: usability review, 2026-12-06).
  const menuBoxRef = useRef(null);
  const [menuUp, setMenuUp] = useState(false);
  useLayoutEffect(() => {
    if (!menuOpen) { setMenuUp(false); return; }
    const holder = menuRef.current, box = menuBoxRef.current;
    if (!holder || !box) return;
    setMenuUp(opensUpward(holder.getBoundingClientRect(), box.offsetHeight, window.innerHeight));
  }, [menuOpen]);
  // The grip says what it is for the moment the pointer is on it (it had no label).
  const [gripTip, setGripTip] = useState(false);
  // The counter says what it counts when the pointer is on it ("Step 1 is opening this page").
  const [countTipOn, setCountTipOn] = useState(false);
  // The steps the saved test will have (content/index.js keeps the number); `actionCount`
  // is what the recorder has heard, which is more.
  const shown = stepCount == null ? actionCount : stepCount;
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { setMenuOpen(false); try { onOwnEscape && onOwnEscape(); } catch { /* not wired */ } } };
    document.addEventListener('mousedown', close, true);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', close, true); document.removeEventListener('keydown', esc, true); };
  }, [menuOpen]);

  const checking = !!activeCheckKind || isInspecting || isNetworkPanelOpen;
  const failed = saveState === 'failed';
  const stateColor = failed ? T.status.danger.solid : isPaused ? T.status.warning.solid : T.status.recording;
  const stateLabel = failed ? 'Not saved' : isPaused ? 'Paused' : inserting ? 'Adding steps' : 'Recording';

  return (
    <div style={{
      ...baseText,
      display: 'flex', alignItems: 'center', gap: '2px',
      height: '40px', padding: '0 6px 0 4px', borderRadius: radius.pill,
      background: chrome.glass, color: chrome.text,
      backdropFilter: 'blur(16px) saturate(160%)', WebkitBackdropFilter: 'blur(16px) saturate(160%)',
      border: `1px solid ${chrome.borderStrong}`,
      boxShadow: `${chrome.shadow}, inset 0 1px 0 ${alpha(T.neutral[0], 0.06)}`,
      userSelect: 'none',
    }}>
      {/* Status: also the drag handle */}
      <div
        onPointerDown={onHandlePointerDown}
        onDoubleClick={onHandleDoubleClick}
        title={`${isPaused ? 'Recording paused' : 'Recording your actions'}. Drag to move the toolbar; double-click to put it back.`}
        aria-label="Move the toolbar"
        onMouseEnter={() => setGripTip(true)} onMouseLeave={() => setGripTip(false)} onMouseDown={() => setGripTip(false)}
        style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '8px', height: '30px', padding: '0 10px 0 4px', borderRadius: radius.pill, cursor: onHandlePointerDown ? 'grab' : 'default', touchAction: 'none' }}
      >
        <span aria-hidden="true" style={{ color: gripTip ? chrome.text : chrome.muted, display: 'flex', alignItems: 'center', justifyContent: 'center', width: '18px', height: '24px', borderRadius: radius.sm, background: gripTip ? chrome.hover : 'transparent' }}><Icon name="grip" size={14} /></span>
        {gripTip && !countTipOn && onHandlePointerDown && (
          <span role="tooltip" data-testid="grip-tip" style={{
            ...baseText, position: 'absolute', top: '38px', left: '0', width: 'max-content', maxWidth: '240px', padding: '6px 8px', borderRadius: radius.sm,
            background: T.neutral[800], color: T.neutral[100], border: `1px solid ${chrome.borderStrong}`,
            fontSize: font.size.xs, fontWeight: font.weight.medium, lineHeight: 1.4, whiteSpace: 'normal',
            boxShadow: `0 6px 16px -4px ${alpha(T.neutral[950], 0.6)}`, pointerEvents: 'none', zIndex: 2,
          }}>Move: drag the toolbar anywhere. Double-click to put it back.</span>
        )}
        <span aria-hidden="true" style={{ position: 'relative', width: '8px', height: '8px', flexShrink: 0 }}>
          {!isPaused && !failed && (
            <span style={{ position: 'absolute', inset: '-4px', borderRadius: '50%', background: alpha(T.status.recording, 0.35), animation: 'qa-rec-ring 1.6s ease-out infinite' }} />
          )}
          <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: stateColor, boxShadow: `0 0 0 1px ${alpha(T.neutral[950], 0.4)}`, animation: isPaused || failed ? 'none' : 'qa-rec-pulse 1.6s ease-in-out infinite' }} />
        </span>
        <span style={{ color: isPaused ? T.status.warning.dark.fg : failed ? T.status.danger.dark.fg : chrome.text, fontSize: font.size.sm, fontWeight: font.weight.semibold, letterSpacing: '-0.005em' }}>
          {stateLabel}
        </span>
        <span data-testid="step-count" aria-label={stepTip ? `${stepsText(shown)}. ${stepTip}` : undefined}
          onMouseEnter={() => setCountTipOn(true)} onMouseLeave={() => setCountTipOn(false)}
          style={{ color: chrome.subtle, fontSize: font.size.sm, fontWeight: font.weight.medium, whiteSpace: 'nowrap', ...tabular }}>
          {stepsText(shown)}
        </span>
        {countTipOn && stepTip && (
          <span role="tooltip" data-testid="count-tip" style={{
            ...baseText, position: 'absolute', top: '38px', left: '0', width: 'max-content', maxWidth: '260px', padding: '6px 8px', borderRadius: radius.sm,
            background: T.neutral[800], color: T.neutral[100], border: `1px solid ${chrome.borderStrong}`,
            fontSize: font.size.xs, fontWeight: font.weight.medium, lineHeight: 1.4, whiteSpace: 'normal',
            boxShadow: `0 6px 16px -4px ${alpha(T.neutral[950], 0.6)}`, pointerEvents: 'none', zIndex: 2,
          }}>{stepTip}</span>
        )}
      </div>

      {/* Saving is failing. A refused sign-in is spelled out in full: the user has to act on it. */}
      {syncError && (
        <span role="status" style={{
          display: 'inline-flex', alignItems: 'center', gap: '6px', height: '22px', padding: '0 8px', marginRight: '4px', borderRadius: radius.pill,
          background: alpha(T.status.danger.solid, 0.16), color: T.status.danger.dark.fg, fontSize: '11px', fontWeight: font.weight.semibold,
          maxWidth: syncAuthError ? 'none' : '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }} title={syncAuthError ? 'Replayable refused the sign-in. Open the extension and sign in again; steps recorded meanwhile are kept and saved afterwards.' : syncError}>
          <span aria-hidden="true" style={{ width: '6px', height: '6px', borderRadius: '50%', background: T.status.danger.solid, flexShrink: 0 }} />
          {/* The reason is part of the chip; what happens to the steps is the line under the toolbar. */}
          {syncAuthError ? 'Sign in again: steps are not being saved' : (syncReason || 'Not saving')}
        </span>
      )}

      <Sep />

      <ToolBtn icon onClick={isPaused ? onResume : onPause} label={isPaused ? 'Resume recording' : 'Pause recording'}>
        <Icon name={isPaused ? 'play' : 'pause'} />
      </ToolBtn>

      {onUndo && (
        <ToolBtn icon onClick={onUndo} disabled={!canUndo} label={canUndo ? 'Undo last step: removes the most recent step from this test' : 'Undo last step. Nothing to undo yet: it takes back a step recorded on this page'}>
          <Icon name="undo" />
        </ToolBtn>
      )}

      {onCopyLastStep && (
        <ToolBtn icon onClick={onCopyLastStep} disabled={!canCopy} label={canCopy ? 'Copy last step: paste it into any test on the dashboard' : 'Copy last step. Nothing to copy yet: record a step first'}>
          <Icon name="copy" />
        </ToolBtn>
      )}

      {onOpenSession && (
        <ToolBtn icon onClick={onOpenSession} label="View steps: open this test in the dashboard to see every step and check saved so far (new tab)">
          <Icon name="external" />
        </ToolBtn>
      )}

      {hasComparisons && (
        <ToolBtn icon onClick={onExportReport} label="Report: export the Figma comparison report as PDF">
          <Icon name="report" />
        </ToolBtn>
      )}

      <Sep />

      <div ref={menuRef} style={{ position: 'relative', display: 'inline-flex' }}>
        <ToolBtn onClick={() => setMenuOpen(o => !o)} active={checking || menuOpen} label="Add a check to this test" tooltip={!menuOpen} aria-haspopup="menu" aria-expanded={menuOpen}>
          {/* The visible text stays "+ Add check": the validation harness finds the button by it. */}
          <span aria-hidden="true" style={{ fontSize: '15px', fontWeight: font.weight.regular, lineHeight: 1, marginTop: '-1px' }}>+</span> Add check
          <Icon name="chevronDown" size={12} style={{ opacity: 0.7, transform: menuOpen ? 'rotate(180deg)' : 'none', transition: transition('transform') }} />
        </ToolBtn>
        {menuOpen && (
          <div role="menu" ref={menuBoxRef} data-opens={menuUp ? 'up' : 'down'} style={{
            ...darkSurface({ r: radius.lg }),
            position: 'absolute', ...(menuUp ? { bottom: '38px' } : { top: '38px' }), right: 0, width: '296px', padding: '6px', zIndex: 1,
            animation: 'qa-pop-in 140ms cubic-bezier(0.2, 0, 0, 1)',
          }}>
            <div style={{ ...eyebrow(true), padding: '6px 8px 6px' }}>What should be true here?</div>
            {checkMenuFor({ figmaConnected }).map(item => {
              const active = item.kind === activeCheckKind || (item.kind === 'figma' && isInspecting) || (item.kind === 'network' && isNetworkPanelOpen);
              // Without a Figma file the entry is plainly not available: it is the last one,
              // it says why, and a press shows the same line instead of a panel with nothing
              // to do in it.
              const off = item.off;
              const hint = item.hint;
              const glyph = MENU_GLYPH[item.kind] || '•'; // a kind without its glyph must not take the toolbar down
              return (
                <Fragment key={item.kind}>
                {item.divider && <div role="separator" style={{ height: '1px', background: chrome.border, margin: '6px 4px' }} />}
                <button role="menuitem" aria-disabled={off || undefined} onClick={() => { setMenuOpen(false); onAddCheck(item.kind); }} style={{
                  opacity: off ? 0.55 : 1,
                  display: 'flex', alignItems: 'flex-start', gap: '10px', width: '100%', textAlign: 'left', background: active ? chrome.accentSoft : 'transparent',
                  border: 'none', borderRadius: radius.md, padding: '8px', cursor: 'pointer', fontFamily: fontStack, fontFeatureSettings: fontFeatures, transition: transition(),
                }}
                  onMouseEnter={e => { if (!active) e.currentTarget.style.background = chrome.hover; }}
                  onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent'; }}>
                  <span aria-hidden="true" style={{
                    width: '24px', height: '24px', borderRadius: radius.sm, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: active ? chrome.accent : chrome.raised, border: `1px solid ${active ? 'transparent' : chrome.border}`,
                    color: active ? T.neutral[0] : chrome.muted, fontSize: '12px', fontWeight: font.weight.semibold,
                  }}>{glyph.length > 1 ? <Icon name={glyph} size={13} /> : glyph}</span>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: font.size.md, fontWeight: font.weight.medium, color: active ? chrome.accentText : chrome.text, lineHeight: 1.35 }}>{item.label}</span>
                    <span style={{ display: 'block', fontSize: font.size.xs, color: chrome.muted, marginTop: '1px', lineHeight: 1.4 }}>{hint}</span>
                  </span>
                </button>
                </Fragment>
              );
            })}
            <div role="separator" style={{ height: '1px', background: chrome.border, margin: '6px 4px' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '4px 8px 6px', fontSize: font.size.xs, color: chrome.subtle }}>
              <span>Tip: hold {isMac ? 'Option (⌥)' : 'Alt'} and click anything to check it</span>
              {onOpenGuide && <button type="button" onClick={() => { setMenuOpen(false); onOpenGuide(); }} style={{ background: 'none', border: 'none', padding: 0, color: chrome.accentText, fontSize: font.size.xs, cursor: 'pointer', fontFamily: fontStack, whiteSpace: 'nowrap' }}>What can I check?</button>}
            </div>
          </div>
        )}
      </div>

      <button onClick={onStop} disabled={saveState === 'saving'} title={failed ? 'Try again to save this test' : 'Stop and save this test'} aria-label={failed ? 'Retry save' : saveState === 'saving' ? 'Saving' : 'Stop and save this test'} style={{
        ...chromeBtn(),
        marginLeft: '8px', height: '28px', padding: '0 12px 0 10px', borderRadius: radius.pill,
        background: T.status.danger.solid, color: T.neutral[0], fontWeight: font.weight.semibold,
        boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.18)}, 0 1px 2px ${alpha(T.neutral[950], 0.4)}`,
        cursor: saveState === 'saving' ? 'default' : 'pointer', opacity: saveState === 'saving' ? 0.7 : 1,
      }}
        onMouseEnter={e => { if (saveState !== 'saving') e.currentTarget.style.background = T.status.danger.fg; }}
        onMouseLeave={e => { e.currentTarget.style.background = T.status.danger.solid; }}>
        {saveState !== 'saving' && !failed && <Icon name="stop" size={12} />}
        {saveState === 'saving' ? 'Saving…' : failed ? 'Retry save' : 'Stop'}
      </button>
    </div>
  );
}

function Sep() {
  return <div aria-hidden="true" style={{ width: '1px', height: '16px', background: chrome.borderStrong, margin: '0 4px', flexShrink: 0 }} />;
}

// A toolbar button with its own tooltip (the page's CSS cannot style a native one, and it
// appears late). `label` is the accessible name and the tooltip text.
function ToolBtn({ children, onClick, label, active, disabled, icon = false, tooltip = true, ...rest }) {
  const [hover, setHover] = useState(false);
  const [tip, setTip] = useState(false);
  const timer = useRef(null);
  const show = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setTip(true), 350); };
  const hide = () => { clearTimeout(timer.current); setTip(false); };
  useEffect(() => () => clearTimeout(timer.current), []);
  const base = icon ? chromeIconBtn({ active }) : chromeBtn({ active });
  return (
    // The hover is heard on the wrapper (a greyed-out button lets the pointer through to
    // it): its tooltip is the only thing that says why the button is grey.
    <span style={{ position: 'relative', display: 'inline-flex', cursor: disabled ? 'default' : undefined }} onMouseEnter={() => { setHover(true); show(); }} onMouseLeave={() => { setHover(false); hide(); }}>
      <button onClick={(e) => { hide(); onClick?.(e); }} aria-label={label} disabled={disabled} {...rest}
        onFocus={show} onBlur={hide}
        style={{
          ...base,
          height: '30px', ...(icon ? { width: '30px' } : { padding: '0 10px' }),
          color: active ? chrome.accentText : hover && !disabled ? chrome.text : chrome.muted,
          background: active ? chrome.accentSoft : hover && !disabled ? chrome.hover : 'transparent',
          opacity: disabled ? 0.38 : 1, cursor: disabled ? 'default' : 'pointer', pointerEvents: disabled ? 'none' : 'auto',
        }}>{children}</button>
      {tooltip && tip && label && (
        <span role="tooltip" style={{
          ...baseText, position: 'absolute', top: '38px', left: '50%', transform: 'translateX(-50%)',
          width: 'max-content', maxWidth: '240px', padding: '6px 8px', borderRadius: radius.sm,
          background: T.neutral[800], color: T.neutral[100], border: `1px solid ${chrome.borderStrong}`,
          fontSize: font.size.xs, fontWeight: font.weight.medium, lineHeight: 1.4, whiteSpace: 'normal', textAlign: 'center',
          boxShadow: `0 6px 16px -4px ${alpha(T.neutral[950], 0.6)}`, pointerEvents: 'none', zIndex: 2,
          animation: 'qa-fade-in 120ms ease-out',
        }}>{label}</span>
      )}
    </span>
  );
}

// Does a menu of `height` under a button at `rect` open upward? Only when it does not fit
// below and there is more room above than below.
export function opensUpward(rect, height, windowHeight, gap = 38) {
  if (!rect || !height) return false;
  const below = windowHeight - (rect.top + gap) - 8;
  const above = rect.bottom - gap - 8;
  return height > below && above > below;
}
