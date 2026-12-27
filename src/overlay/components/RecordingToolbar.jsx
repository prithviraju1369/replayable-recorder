import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { T, alpha, chrome, fontStack, fontFeatures, baseText, chromeBtn, chromeIconBtn, darkSurface, tabular, transition, radius, font } from '../../design/ui.js';
import Icon from './Icons.jsx';
import { stepsText } from '../../services/keptSteps.js';
import { CHECK_MENU, checkMenuFor, checkKeysText, CHECK_KEYS } from './checkMenu.js';

// The recording toolbar: status, pause, undo, one "Add check" menu, stop.
// Every tool the extension has is reachable from the menu, described by what it checks
// (the entries and their order: checkMenu.js).
export { CHECK_MENU };

// Whether the toolbar rests low on the window: its buttons' tips then open above it.
const LowContext = createContext(false);

// One glyph per menu entry, so the list scans at a glance.
const MENU_GLYPH = { thing: 'target', page: '▣', 'element-visible': 'target', 'element-has': 'search', accessible: 'accessibility', 'text-visible': 'T', 'url-contains': '/', network: 'network', figma: 'F', spacing: '↔', remember: '=', list: '≡', 'page-health': '♥', 'looks-same': '▣' };

export default function RecordingToolbar({
  isPaused, actionCount, stepCount, stepTip, syncError, syncReason, syncAuthError,
  activeCheckKind, isInspecting, isNetworkPanelOpen, figmaConnected,
  canUndo, saveState, canCopy, inserting,
  onPause, onResume, onStop, onUndo, onAddCheck, onOpenSession, onCopyLastStep,
  onHandlePointerDown, onHandleDoubleClick, onOpenGuide, onOpenProjectSettings, onOwnEscape, onCancelCheck, low = false,
}) {
  // Its tips open above it when it rests low on the window (its place since 1.0.37).
  const tipAt = low ? { bottom: '34px' } : { top: '34px' };
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  // The menu opens upward when the toolbar was dragged so low that the menu would fall off
  // the window (its lower entries could not be reached: usability review, 2026-12-06).
  const menuBoxRef = useRef(null);
  const [menuUp, setMenuUp] = useState(false);
  const [hinted, setHinted] = useState(null);   // the entry whose explanation is shown
  const items = checkMenuFor({ figmaConnected });
  useLayoutEffect(() => {
    if (!menuOpen) { setMenuUp(false); setHinted(null); return; }
    const holder = menuRef.current, box = menuBoxRef.current;
    if (!holder || !box) return;
    setMenuUp(opensUpward(holder.getBoundingClientRect(), box.offsetHeight, window.innerHeight));
  }, [menuOpen]);
  // The grip says what it is for the moment the pointer is on it (it had no label).
  const [gripTip, setGripTip] = useState(false);
  // In a window as narrow as a phone (a phone design is checked at the phone's size) the
  // bar must still fit: the count loses its word, "9" for "9 steps".
  const [narrow, setNarrow] = useState(() => window.innerWidth < 440);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 440);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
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
    document.addEventListener('click', close, true);   // a press on another button of the bar comes as a click alone (recorder/pageHold.js)
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', close, true); document.removeEventListener('click', close, true); document.removeEventListener('keydown', esc, true); };
  }, [menuOpen]);

  const checking = !!activeCheckKind || isInspecting || isNetworkPanelOpen;
  // A check started by its keys while the menu was open: the menu has done its work.
  useEffect(() => { if (checking) setMenuOpen(false); }, [checking, activeCheckKind]);
  const failed = saveState === 'failed';
  const stateColor = failed ? T.status.danger.solid : isPaused ? T.status.warning.solid : T.status.recording;
  const stateLabel = failed ? 'Not saved' : isPaused ? 'Paused' : inserting ? 'Adding steps' : 'Recording';

  return (
    <LowContext.Provider value={low}>
    <div style={{
      ...baseText,
      display: 'flex', alignItems: 'center', gap: '2px',
      height: '36px', padding: '0 5px 0 4px', borderRadius: radius.pill,
      background: chrome.glass, color: chrome.text,
      backdropFilter: 'blur(16px) saturate(160%)', WebkitBackdropFilter: 'blur(16px) saturate(160%)',
      border: `1px solid ${chrome.borderStrong}`,
      // a short shadow: the long one darkened the header of the page under the bar
      boxShadow: `0 4px 12px -4px ${alpha(T.neutral[950], 0.45)}, inset 0 1px 0 ${alpha(T.neutral[0], 0.06)}`,
      userSelect: 'none',
    }}>
      {/* Status: also the drag handle */}
      <div
        onPointerDown={onHandlePointerDown}
        onDoubleClick={onHandleDoubleClick}
        title={`${isPaused ? 'Recording paused' : 'Recording your actions'}. Drag to move the toolbar; double-click to put it back.`}
        aria-label="Move the toolbar"
        onMouseEnter={() => setGripTip(true)} onMouseLeave={() => setGripTip(false)} onMouseDown={() => setGripTip(false)}
        style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '7px', height: '28px', padding: '0 8px 0 2px', borderRadius: radius.pill, cursor: onHandlePointerDown ? 'grab' : 'default', touchAction: 'none' }}
      >
        <span aria-hidden="true" style={{ color: gripTip ? chrome.text : chrome.muted, display: 'flex', alignItems: 'center', justifyContent: 'center', width: '18px', height: '24px', borderRadius: radius.sm, background: gripTip ? chrome.hover : 'transparent' }}><Icon name="grip" size={14} /></span>
        {gripTip && !countTipOn && onHandlePointerDown && (
          <span role="tooltip" data-testid="grip-tip" style={{
            ...baseText, position: 'absolute', ...tipAt, left: '0', width: 'max-content', maxWidth: '240px', padding: '6px 8px', borderRadius: radius.sm,
            background: T.neutral[800], color: T.neutral[100], border: `1px solid ${chrome.borderStrong}`,
            fontSize: font.size.xs, fontWeight: font.weight.medium, lineHeight: 1.4, whiteSpace: 'normal',
            boxShadow: `0 6px 16px -4px ${alpha(T.neutral[950], 0.6)}`, pointerEvents: 'none', zIndex: 2,
          }}>Drag to move. Double-click to put it back.</span>
        )}
        <span aria-hidden="true" style={{ position: 'relative', width: '8px', height: '8px', flexShrink: 0 }}>
          {!isPaused && !failed && (
            <span style={{ position: 'absolute', inset: '-4px', borderRadius: '50%', background: alpha(T.status.recording, 0.35), animation: 'qa-rec-ring 1.6s ease-out infinite' }} />
          )}
          <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: stateColor, boxShadow: `0 0 0 1px ${alpha(T.neutral[950], 0.4)}`, animation: isPaused || failed ? 'none' : 'qa-rec-pulse 1.6s ease-in-out infinite' }} />
        </span>
        {/* A short "Rec" beside the pulsing dot while recording (the whole word made the bar
            a fifth wider (the owner, 2026-12-15:
            "we should not occupy the majority of screen"). Screen readers still hear it. */}
        {(isPaused || failed)
          ? <span data-testid="rec-state" style={{ minWidth: '50px', color: isPaused ? T.status.warning.dark.fg : T.status.danger.dark.fg, fontSize: font.size.sm, fontWeight: font.weight.semibold, letterSpacing: '-0.005em' }}>{stateLabel}</span>
          : <span data-testid="rec-state" aria-label={stateLabel} style={{ color: chrome.text, fontSize: font.size.sm, fontWeight: font.weight.semibold, letterSpacing: '0.02em' }}>Rec</span>}
        <span data-testid="step-count" aria-label={stepTip ? `${stepsText(shown)}. ${stepTip}` : undefined}
          onMouseEnter={() => setCountTipOn(true)} onMouseLeave={() => setCountTipOn(false)}
          style={{ color: chrome.text, fontSize: font.size.sm, fontWeight: font.weight.medium, whiteSpace: 'nowrap', ...tabular, ...((isPaused || failed) ? { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' } : { minWidth: narrow ? '0' : '50px' }) }}>
          {narrow ? String(shown) : stepsText(shown)}
        </span>
        {countTipOn && stepTip && (
          <span role="tooltip" data-testid="count-tip" style={{
            ...baseText, position: 'absolute', ...tipAt, left: '0', width: 'max-content', maxWidth: '260px', padding: '6px 8px', borderRadius: radius.sm,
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

      <ToolBtn icon onClick={isPaused ? onResume : onPause} label={isPaused ? 'Resume' : 'Pause'}>
        <Icon name={isPaused ? 'play' : 'pause'} />
      </ToolBtn>

      {onUndo && (
        <ToolBtn icon onClick={onUndo} disabled={!canUndo} label={canUndo ? 'Undo the last step' : 'Nothing to undo on this page'}>
          <Icon name="undo" />
        </ToolBtn>
      )}

      <Sep />

      <div ref={menuRef} style={{ position: 'relative', display: 'inline-flex' }}>
        <ToolBtn onClick={() => { if (!menuOpen && checking && onCancelCheck) onCancelCheck(); setMenuOpen(o => !o); }} active={checking || menuOpen} label="Add a check" tooltip={false} aria-haspopup="menu" aria-expanded={menuOpen}>
          {/* The visible text stays "+ Add check": the validation harness finds the button by it. */}
          <span aria-hidden="true" style={{ fontSize: '15px', fontWeight: font.weight.regular, lineHeight: 1, marginTop: '-1px' }}>+</span> Add check
          <Icon name="chevronDown" size={12} style={{ opacity: 0.7, transform: menuOpen ? 'rotate(180deg)' : 'none', transition: transition('transform') }} />
        </ToolBtn>
        {menuOpen && (
          <div role="menu" ref={menuBoxRef} data-opens={menuUp ? 'up' : 'down'} onMouseLeave={() => setHinted(null)} style={{
            ...darkSurface({ r: radius.lg }),
            position: 'absolute', ...(menuUp ? { bottom: '34px' } : { top: '34px' }), right: 0, width: narrow ? '280px' : isMac ? '316px' : '348px', padding: '5px', zIndex: 1,
            display: 'flex', flexDirection: 'column',
            animation: 'qa-pop-in 140ms cubic-bezier(0.2, 0, 0, 1)',
          }}>
            {/* One line an entry. What an entry is for is said in ONE place under the list,
                for the entry the pointer is on: every entry carried two or three lines of
                it and the menu covered a seventh of the window (review, 2026-12-15). */}
            {items.map(item => {
              const active = item.kind === activeCheckKind || (item.kind === 'figma' && isInspecting) || (item.kind === 'network' && isNetworkPanelOpen);
              // Without a Figma token the entry is plainly not available: it is the last one,
              // greyed, and its line says why.
              const off = item.off;
              const glyph = MENU_GLYPH[item.kind] || '•'; // a kind without its glyph must not take the toolbar down
              const lit = active || hinted === item.kind;
              return (
                <Fragment key={item.kind}>
                {item.divider && <div role="separator" style={{ height: '1px', background: chrome.border, margin: '4px 4px' }} />}
                <button role="menuitem" aria-keyshortcuts={off ? undefined : `Alt+Shift+${CHECK_KEYS[item.kind]}`} aria-disabled={off || undefined} title={item.hint} onClick={() => { if (off) { setHinted(item.kind); return; } setMenuOpen(false); onAddCheck(item.kind); }} style={{
                  opacity: off ? 0.55 : 1,
                  display: 'flex', alignItems: 'center', gap: '8px', width: '100%', height: '30px', textAlign: 'left', background: active ? chrome.accentSoft : lit ? chrome.hover : 'transparent',
                  border: 'none', borderRadius: radius.md, padding: '0 8px', cursor: off ? 'default' : 'pointer', fontFamily: fontStack, fontFeatureSettings: fontFeatures, transition: transition(),
                }}
                  onMouseEnter={() => setHinted(item.kind)} onFocus={() => setHinted(item.kind)}>
                  <span aria-hidden="true" style={{
                    width: '18px', height: '18px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: active ? chrome.accentText : chrome.muted, fontSize: '12px', fontWeight: font.weight.semibold,
                  }}>{glyph.length > 1 ? <Icon name={glyph} size={13} /> : glyph}</span>
                  <span style={{ minWidth: 0, fontSize: font.size.md, fontWeight: font.weight.medium, color: active ? chrome.accentText : chrome.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>
                  {!off && !narrow && <span data-testid="check-keys" style={{ marginLeft: 'auto', paddingLeft: '8px', flexShrink: 0, fontSize: font.size.xs, color: chrome.muted, whiteSpace: 'nowrap' }}>{checkKeysText(item.kind, isMac)}</span>}
                </button>
                </Fragment>
              );
            })}
            {/* Opened upward, the menu grows at its top: the explanation is then the first
                line, so the entries stay under the pointer when it is longer or shorter
                (below them, a three-line explanation pushed every entry up by a line and
                the click landed on the neighbour: found 2026-12-18). */}
            <div role="separator" style={{ height: '1px', background: chrome.border, margin: '4px 4px', flexShrink: 0, order: menuUp ? -1 : 0 }} />
            <div data-testid="menu-hint" aria-live="polite" style={{ order: menuUp ? -2 : 0, minHeight: '32px', padding: '3px 8px 4px', fontSize: font.size.xs, color: chrome.muted, lineHeight: 1.4 }}>
              {(items.find(i => i.kind === hinted) || {}).hint || `To check something in an open menu or tooltip, point at it and press ${checkKeysText('thing', isMac)}. Or hold ${isMac ? 'Option (⌥)' : 'Alt'} and click it.`}
              {/* The greyed Figma entry says why, and this is the way there (review of 2026-12-21:
                  the reason named "the project's settings" and nothing led to them). */}
              {onOpenProjectSettings && (items.find(i => i.kind === hinted) || {}).off && hinted === 'figma' && (
                <> <MenuLink data-testid="menu-figma-token" onClick={() => { setMenuOpen(false); onOpenProjectSettings(); }} title="Opens this project's settings on the dashboard (new tab)">Add the token ↗</MenuLink></>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '2px 8px 5px', fontSize: font.size.xs }}>
              {onOpenSession && <MenuLink onClick={() => { setMenuOpen(false); onOpenSession(); }} title="Open this test in the dashboard to see every step saved so far (new tab)">View steps</MenuLink>}
              {onCopyLastStep && <MenuLink disabled={!canCopy} onClick={() => { setMenuOpen(false); onCopyLastStep(); }} title={canCopy ? 'Copy the last step: paste it into any test on the dashboard' : 'Nothing to copy yet: record a step first'}>Copy last step</MenuLink>}
              {onOpenGuide && <MenuLink onClick={() => { setMenuOpen(false); onOpenGuide(); }} title="The list of everything that can be checked (new tab)" style={{ marginLeft: 'auto' }}>What can I check?</MenuLink>}
            </div>
          </div>
        )}
      </div>

      <button onClick={onStop} disabled={saveState === 'saving'} title={failed ? 'Try again to save this test' : 'Stop and save this test'} aria-label={failed ? 'Retry save' : saveState === 'saving' ? 'Saving' : 'Stop and save this test'} style={{
        ...chromeBtn(),
        marginLeft: '4px', height: '26px', padding: '0 11px 0 9px', borderRadius: radius.pill,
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
    </LowContext.Provider>
  );
}

// A small text link in the menu's last line.
function MenuLink({ children, onClick, disabled, title, style }) {
  return <button type="button" onClick={onClick} disabled={disabled} title={title} style={{ background: 'none', border: 'none', padding: 0, color: disabled ? chrome.subtle : chrome.accentText, opacity: disabled ? 0.6 : 1, fontSize: font.size.xs, cursor: disabled ? 'default' : 'pointer', fontFamily: fontStack, whiteSpace: 'nowrap', ...style }}>{children}</button>;
}

function Sep() {
  return <div aria-hidden="true" style={{ width: '1px', height: '14px', background: chrome.borderStrong, margin: '0 3px', flexShrink: 0 }} />;
}

// A toolbar button with its own tooltip (the page's CSS cannot style a native one, and it
// appears late). `label` is the accessible name and the tooltip text.
function ToolBtn({ children, onClick, label, active, disabled, icon = false, tooltip = true, ...rest }) {
  const low = useContext(LowContext);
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
          height: '28px', ...(icon ? { width: '28px' } : { padding: '0 8px' }),
          color: active ? chrome.accentText : (hover || !icon) && !disabled ? chrome.text : chrome.muted,
          background: active ? chrome.accentSoft : hover && !disabled ? chrome.hover : 'transparent',
          opacity: disabled ? 0.38 : 1, cursor: disabled ? 'default' : 'pointer', pointerEvents: disabled ? 'none' : 'auto',
        }}>{children}</button>
      {tooltip && tip && label && (
        <span role="tooltip" style={{
          ...baseText, position: 'absolute', ...(low ? { bottom: '34px' } : { top: '34px' }), left: '50%', transform: 'translateX(-50%)',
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
export function opensUpward(rect, height, windowHeight, gap = 34) {
  if (!rect || !height) return false;
  const below = windowHeight - (rect.top + gap) - 8;
  const above = rect.bottom - gap - 8;
  return height > below && above > below;
}
