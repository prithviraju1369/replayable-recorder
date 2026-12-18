import React from 'react';
import { createRoot } from 'react-dom/client';
import RecordingToolbar from './components/RecordingToolbar';
import InspectorPanel from './components/InspectorPanel';
import NetworkPanel from './components/NetworkPanel';
import ElementHasPanel from './components/ElementHasPanel';
import ThingCard from './components/ThingCard';
import ValuesCard from './components/ValuesCard';
import PageCard from './components/PageCard';
import RememberPanel from './components/RememberPanel';
import ListPanel from './components/ListPanel';
import PageHealthPanel from './components/PageHealthPanel';
import LooksPanel from './components/LooksPanel';
import AccessibilityPanel from './components/AccessibilityPanel';
import CheckPromptBar from './components/CheckPromptBar';
import DraggableDock from './components/DraggableDock';
import ToolbarNotice from './components/ToolbarNotice';
import { valuesCardKey } from './components/cardKit.js';
import { saveFailureText } from '../services/saveMessages.js';
import './overlay.css';

let root = null;

// The line under the toolbar while a recording adds steps to an existing test.
export function insertLine({ testName, afterSequence } = {}) {
  const name = testName ? `“${testName}”` : 'the test';
  return afterSequence > 0 ? `Adding steps to ${name} after step ${afterSequence}` : `Adding steps to ${name} at the start`;
}

const DEFAULT_STATE = {
  isPaused: false,
  isInspecting: false,
  isMeasuring: false,
  // The check being added right now: { kind, added } or null (see CHECK_MENU in RecordingToolbar)
  activeCheck: null,
  toolbarPosition: null,   // { x, y } once the user has dragged the toolbar; null = docked (bottom middle)
  isNetworkPanelOpen: false,
  actionCount: 0,
  stepCount: null,
  stepTip: null,
  syncReason: null,
  networkEvents: [],
  networkSteps: {},
  elementHas: null,
  remember: null,
  remembered: {},
  list: null,
  pageHealth: null,
  looks: null,
  a11y: null,
  networkUntrackedCount: 0,
  // Inspector panel state
  figmaNodes: [],
  mappedElements: {},
  activeNodeId: null,
  comparisonResult: null,
  figmaBrowserState: null,
  figmaConnected: false,
  childMatches: null,
  childStats: null,
  childLoading: false,
  childImages: {},
  comparisonResults: {},
  savedChecks: [],
  activeInspectorTab: 'figma',
  compareGroups: null,
  syncError: null,
  syncAuthError: false,
  canUndo: false,
  notice: null,
  saveState: null,
  saveFailure: null,
  canCopy: false,
  insertInfo: null,
};

export function mountOverlay(container, handlers) {
  root = createRoot(container);
  renderOverlay(handlers, DEFAULT_STATE);
}

export function renderOverlay(handlers, state) {
  if (!root) return;

  const s = { ...DEFAULT_STATE, ...state };

  root.render(
    <div style={{ pointerEvents: 'none' }}>
      {/* Recording toolbar: docked at the bottom, in the middle; draggable by its status area */}
      <DraggableDock position={s.toolbarPosition} onMoved={handlers.onToolbarMoved}>
        {({ onHandlePointerDown, onHandleDoubleClick, low }) => (<>
        <RecordingToolbar
          low={low}
          isPaused={s.isPaused}
          actionCount={s.actionCount}
          stepCount={s.stepCount}
          stepTip={s.stepTip}
          onOwnEscape={handlers.onOwnEscape}
          onCancelCheck={handlers.onCancelCheck}
          activeCheckKind={s.activeCheck?.kind || null}
          isInspecting={s.isInspecting}
          isNetworkPanelOpen={s.isNetworkPanelOpen}
          figmaConnected={s.figmaConnected}
          hasComparisons={Object.keys(s.comparisonResults || {}).length > 0}
          syncError={s.syncError}
          syncReason={s.syncReason}
          syncAuthError={s.syncAuthError}
          onPause={handlers.onPause}
          onResume={handlers.onResume}
          onStop={handlers.onStop}
          onUndo={handlers.onUndo}
          canUndo={s.canUndo}
          saveState={s.saveState}
          onOpenSession={handlers.onOpenSession}
          onCopyLastStep={handlers.onCopyLastStep}
          canCopy={s.canCopy}
          inserting={!!s.insertInfo}
          onAddCheck={handlers.onAddCheck}
          onOpenGuide={handlers.onOpenGuide}
          onExportReport={handlers.onExportReport}
          onHandlePointerDown={onHandlePointerDown}
          onHandleDoubleClick={onHandleDoubleClick}
        />

        {/* Stop could not save: stays until it can. "Retry save" is Stop again. */}
        {(s.saveState === 'failed' || (s.saveState === 'saving' && s.saveFailure)) && (
          <ToolbarNotice tone="danger" text={saveFailureText(s.saveFailure || {})} actionLabel={s.saveState === 'saving' ? 'Saving…' : 'Retry save'} actionBusy={s.saveState === 'saving'} onAction={handlers.onStop} />
        )}
        {/* Saving is failing: why, and what happens to the steps (the chip has room for the reason only). */}
        {s.syncError && !s.syncAuthError && s.syncReason && s.saveState !== 'failed' && <ToolbarNotice tone="danger" text={s.syncError} />}
        {s.insertInfo && <ToolbarNotice tone="accent" text={insertLine(s.insertInfo)} />}
        {s.notice && <ToolbarNotice text={s.notice} onDismiss={handlers.onDismissNotice} />}

        {/* The "Element has…" panel says what to do while it is open; the bar comes back after. */}
        {s.activeCheck && !s.elementHas && !s.a11y && !s.remember && !s.list && !s.pageHealth && !s.looks && !s.pageCard && (
          <CheckPromptBar
            key={s.activeCheck.kind}
            activeCheck={s.activeCheck}
            addedCount={s.activeCheck.added || 0}
            onDone={handlers.onFinishCheck}
            onSubmitText={handlers.onAssertText}
            onSubmitUrl={handlers.onAssertUrl}
            onSubmitPage={handlers.onAssertPage}
            onAction={handlers.onPromptAction}
          />
        )}
        </>)}
      </DraggableDock>

      {/* Network panel keeps its own fixed spot on the right */}
      <div style={{ pointerEvents: 'auto' }}>
        {s.isNetworkPanelOpen && (
          <NetworkPanel
            events={s.networkEvents}
            steps={s.networkSteps}
            acted={(s.stepCount ?? s.actionCount ?? 0) > 1}
            onClose={() => handlers.onToggleNetworkPanel(false)}
            onTrack={handlers.onTrackNetworkRequest}
            onClear={handlers.onClearNetworkLog}
          />
        )}
      </div>

      {/* "Element has…": which part, and what should be true about it */}
      {s.elementHas && s.cardMode && (
        <div style={{ pointerEvents: 'auto' }}>
          <ThingCard
            key={`${s.elementHas.pickId}-${s.elementHas.selected}`}
            anchor={s.cardAnchor}
            avoid={s.cardAvoid}
            item={s.cardItem}
            subject={s.elementHas.subject}
            levels={s.elementHas.levels}
            shown={s.elementHas.shown}
            selected={s.elementHas.selected}
            partsOpen={!!s.elementHas.partsOpen}
            options={s.elementHas.options}
            top={s.elementHas.top}
            facts={s.elementHas.facts}
            remembered={s.remembered}
            controls={s.cardControls}
            cannot={s.elementHas.cannot}
            numberInside={s.elementHas.numberInside}
            onNumber={handlers.onThingNumber}
            rememberLabel={s.elementHas.rememberLabel}
            rememberValue={s.elementHas.rememberValue}
            onSelect={handlers.onElementHasSelect}
            onHover={handlers.onElementHasHover}
            onShowAll={handlers.onElementHasShowAll}
            onAdd={handlers.onElementHasAdd}
            onRemember={handlers.onThingRemember}
            onClose={handlers.onFinishCheck}
          />
        </div>
      )}
      {s.pageCard && (
        <div style={{ pointerEvents: 'auto' }}>
          <PageCard key={s.pageCard.keep ? 'kept' : 'new'} page={s.pageCard} controls={s.cardControls} onAdd={handlers.onPageCardAdd} onOptions={handlers.onPageCardOptions} onClose={handlers.onFinishCheck} />
        </div>
      )}
      {s.elementHas && !s.cardMode && (
        <div style={{ pointerEvents: 'auto' }}>
          <ElementHasPanel
            key={`${s.elementHas.pickId}-${s.elementHas.selected}`}
            side={s.panelSide}
            onSide={handlers.onPanelSide}
            subject={s.elementHas.subject}
            levels={s.elementHas.levels}
            shown={s.elementHas.shown}
            selected={s.elementHas.selected}
            options={s.elementHas.options}
            top={s.elementHas.top}
            facts={s.elementHas.facts}
            remembered={s.remembered}
            onSelect={handlers.onElementHasSelect}
            onHover={handlers.onElementHasHover}
            onShowAll={handlers.onElementHasShowAll}
            onAdd={handlers.onElementHasAdd}
            onClose={handlers.onElementHasClose}
          />
        </div>
      )}

      {/* "Looks the same as last time": which part to keep a picture of, and what to leave out */}
      {s.looks && (
        <div style={{ pointerEvents: 'auto' }}>
          <LooksPanel
            key={s.looks.pickId}
            scope={s.looks.scope}
            levels={s.looks.levels}
            shown={s.looks.shown}
            selected={s.looks.selected}
            strictness={s.looks.strictness}
            ignore={s.looks.ignore}
            pickingIgnore={s.looks.pickingIgnore}
            preview={s.looks.preview}
            previewNote={s.looks.previewNote}
            onSelect={handlers.onLooksSelect}
            onHover={handlers.onLooksHover}
            onShowAll={handlers.onLooksShowAll}
            onWholePage={handlers.onLooksWholePage}
            onStrictness={handlers.onLooksStrictness}
            onPickIgnore={handlers.onLooksPickIgnore}
            onRemoveIgnore={handlers.onLooksRemoveIgnore}
            onAdd={handlers.onLooksAdd}
            onClose={handlers.onLooksClose}
          />
        </div>
      )}

      {/* "Page is healthy…": what the page shows about itself now, and what to keep checking */}
      {s.pageHealth && (
        <div style={{ pointerEvents: 'auto' }}>
          <PageHealthPanel
            key={s.pageHealth.pickId}
            scan={s.pageHealth.scan}
            onCheckLinks={handlers.onPageHealthLinks}
            onAdd={handlers.onPageHealthAdd}
            onClose={handlers.onPageHealthClose}
          />
        </div>
      )}

      {/* "List or table…": which items, and what should be true of them together */}
      {s.list && s.cardMode && (
        <div style={{ pointerEvents: 'auto' }}>
          <ValuesCard
            key={valuesCardKey(s.list)}
            anchor={s.cardAnchor}
            avoid={s.cardAvoid}
            item={s.cardItem}
            controls={s.cardControls}
            kinds={s.list.kinds}
            paged={s.list.paged}
            joined={s.list.joined}
            fromRow={s.list.fromRow}
            onBack={handlers.onListBack}
            candidates={s.list.candidates}
            selected={s.list.selected}
            facts={s.list.facts}
            picked={s.list.picked}
            pickedCount={s.list.pickedCount}
            other={s.list.other}
            pickingOther={s.list.pickingOther}
            dateOrder={s.list.dateOrder}
            onSelect={handlers.onListSelect}
            onHover={handlers.onListHover}
            onLabel={handlers.onListLabel}
            onPickOther={handlers.onListPickOther}
            onClearOther={handlers.onListClearOther}
            onAdd={handlers.onListAdd}
            onClose={handlers.onFinishCheck}
          />
        </div>
      )}
      {s.list && !s.cardMode && (
        <div style={{ pointerEvents: 'auto' }}>
          <ListPanel
            key={`${s.list.pickId}-${s.list.selected}`}
            side={s.panelSide}
            onSide={handlers.onPanelSide}
            picked={s.list.picked}
            pickedCount={s.list.pickedCount}
            other={s.list.other}
            pickingOther={s.list.pickingOther}
            pickingOut={s.list.pickingOut}
            onPickOut={handlers.onListPickOut}
            onLabel={handlers.onListLabel}
            onPickOther={handlers.onListPickOther}
            onClearOther={handlers.onListClearOther}
            candidates={s.list.candidates}
            selected={s.list.selected}
            facts={s.list.facts}
            table={s.list.table}
            clickedText={s.list.clickedText}
            dateOrder={s.list.dateOrder}
            remembered={s.remembered}
            next={s.list.next}
            pickingNext={s.list.pickingNext}
            onSelect={handlers.onListSelect}
            onHover={handlers.onListHover}
            onPickNext={handlers.onListPickNext}
            onClearNext={handlers.onListClearNext}
            onAdd={handlers.onListAdd}
            onClose={handlers.onListClose}
          />
        </div>
      )}

      {/* "Remember a value…": which part, what of it to keep, and its name */}
      {s.remember && (
        <div style={{ pointerEvents: 'auto' }}>
          <RememberPanel
            key={`${s.remember.pickId}-${s.remember.selected}`}
            levels={s.remember.levels}
            shown={s.remember.shown}
            selected={s.remember.selected}
            facts={s.remember.facts}
            parts={s.remember.parts}
            suggestedName={(part) => s.remember.suggested[part == null ? 'all' : part] || s.remember.suggested.all || 'VALUE'}
            taken={Object.keys(s.remembered || {})}
            onSelect={handlers.onRememberSelect}
            onHover={handlers.onRememberHover}
            onShowAll={handlers.onRememberShowAll}
            onAdd={handlers.onRememberAdd}
            onClose={handlers.onRememberClose}
          />
        </div>
      )}

      {/* "Page is accessible": what to scan, the live result, known problems */}
      {s.a11y && (
        <div style={{ pointerEvents: 'auto' }}>
          <AccessibilityPanel
            key={`${s.a11y.pickId}-${s.a11y.scope}-${s.a11y.selected}-${s.a11y.standard}`}
            scope={s.a11y.scope}
            levels={s.a11y.levels}
            shown={s.a11y.shown}
            selected={s.a11y.selected}
            standard={s.a11y.standard}
            failOn={s.a11y.failOn}
            scan={s.a11y.scan}
            onSelect={handlers.onA11ySelect}
            onHover={handlers.onA11yHover}
            onShowAll={handlers.onA11yShowAll}
            onWholePage={handlers.onA11yWholePage}
            onStandard={handlers.onA11yStandard}
            onFailOn={handlers.onA11yFailOn}
            onHoverPlace={handlers.onA11yHoverPlace}
            onAdd={handlers.onA11yAdd}
            onClose={handlers.onA11yClose}
          />
        </div>
      )}

      {/* Inspector panel — floating, draggable */}
      {s.isInspecting && (
        <div style={{ pointerEvents: 'auto' }}>
          <InspectorPanel
            figmaNodes={s.figmaNodes}
            mappedElements={s.mappedElements}
            activeNodeId={s.activeNodeId}
            comparisonResult={s.comparisonResult}
            figmaBrowserState={s.figmaBrowserState}
            figmaConnected={s.figmaConnected}
            childMatches={s.childMatches}
            childStats={s.childStats}
            childLoading={s.childLoading}
            childImages={s.childImages}
            comparisonResults={s.comparisonResults}
            savedChecks={s.savedChecks}
            activeInspectorTab={s.activeInspectorTab}
            onSelectNode={handlers.onSelectNode}
            onStartElementPick={handlers.onStartElementPick}
            onRemoveMapping={handlers.onRemoveMapping}
            onOpenProjectSettings={handlers.onOpenProjectSettings}
            onRecheckFigma={handlers.onRecheckFigma}
            onScrollToElement={handlers.onScrollToElement}
            onChildStartPick={handlers.onChildStartPick}
            onDeleteNode={handlers.onDeleteNode}
            onDeleteChild={handlers.onDeleteChild}
            onSetInspectorTab={handlers.onSetInspectorTab}
            onDeleteSavedCheck={handlers.onDeleteSavedCheck}
            compareGroups={s.compareGroups}
            onSetCompareGroups={handlers.onSetCompareGroups}
            onClose={handlers.onCloseInspector}
          />
        </div>
      )}
    </div>
  );
}

export function unmountOverlay() { root?.unmount(); root = null; }
