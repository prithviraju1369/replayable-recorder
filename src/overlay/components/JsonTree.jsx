import React, { useState } from 'react';
import { T, chrome, monoStack, font } from '../../design/ui.js';
import Icon from './Icons.jsx';

export default function JsonTree({ data, field = 'responseBody', onAddCheck = null, readOnly = false }) {
  return (
    <div style={{ fontFamily: monoStack, fontSize: '11px', lineHeight: '1.65', color: T.neutral[300] }}>
      <JsonNode data={data} path="$" depth={0} field={field} onAddCheck={onAddCheck} readOnly={readOnly} />
    </div>
  );
}

function JsonNode({ data, path, depth, field, onAddCheck, readOnly }) {
  if (data === null) return <JsonLeaf value={null} type="null" path={path} field={field} onAddCheck={onAddCheck} readOnly={readOnly} />;
  if (Array.isArray(data)) return <JsonContainer data={data} path={path} depth={depth} field={field} onAddCheck={onAddCheck} readOnly={readOnly} isArray />;
  if (typeof data === 'object') return <JsonContainer data={data} path={path} depth={depth} field={field} onAddCheck={onAddCheck} readOnly={readOnly} isArray={false} />;
  return <JsonLeaf value={data} type={typeof data} path={path} field={field} onAddCheck={onAddCheck} readOnly={readOnly} />;
}

function JsonContainer({ data, path, depth, field, onAddCheck, readOnly, isArray }) {
  const entries = isArray
    ? data.map((v, i) => [String(i), v])
    : Object.entries(data);

  // Default: objects ≤ 5 keys / arrays ≤ 3 items at depth < 2 start expanded
  const autoExpand = depth < 2 && entries.length <= (isArray ? 3 : 5);
  const [expanded, setExpanded] = useState(autoExpand);

  if (!expanded) {
    return (
      <span>
        <button onClick={() => setExpanded(true)} style={toggleBtnStyle} aria-label="Expand"><Icon name="chevronRight" size={10} /></button>
        <button onClick={() => setExpanded(true)} style={{ ...valueBtnStyle, color: T.neutral[400] }}>{entries.length} {isArray ? (entries.length === 1 ? 'item' : 'items') : (entries.length === 1 ? 'value' : 'values')}</button>
      </span>
    );
  }

  if (depth >= 6) {
    return (
      <span>
        <button onClick={() => setExpanded(false)} style={toggleBtnStyle} aria-label="Collapse"><Icon name="chevronDown" size={10} /></button>
        <span style={{ color: T.neutral[500] }}>… {entries.length} more inside</span>
      </span>
    );
  }

  return (
    <span>
      <button onClick={() => setExpanded(false)} style={toggleBtnStyle} aria-label="Collapse"><Icon name="chevronDown" size={10} /></button>
      {!readOnly && onAddCheck && (
        <button onClick={(e) => { e.stopPropagation(); onAddCheck(field, path, isArray ? entries.length : null, isArray ? 'array' : 'object'); }} style={addBtnStyle}
          title={isArray ? `Check that there are ${entries.length} here` : 'Check that this is there'}>+</button>
      )}
      {entries.map(([k, v]) => {
        const childPath = isArray ? `${path}[${k}]` : `${path}.${k}`;
        return (
          <div key={k} style={{ paddingLeft: '14px' }}>
            <span style={{ color: T.brandDark[700] }}>{isArray ? Number(k) + 1 : k}</span><span style={{ color: T.neutral[500] }}>{isArray ? '. ' : ': '}</span>
            <JsonNode
              data={v}
              path={childPath}
              depth={depth + 1}
              field={field}
              onAddCheck={onAddCheck}
              readOnly={readOnly}
            />
          </div>
        );
      })}
    </span>
  );
}

function JsonLeaf({ value, type, path, field, onAddCheck, readOnly }) {
  const [hovered, setHovered] = useState(false);
  const color =
    type === 'string' ? T.status.success.dark.fg
    : type === 'number' ? T.status.warning.dark.fg
    : type === 'boolean' ? T.status.info.dark.fg
    : T.neutral[500]; // null

  const strVal = type === 'string' ? value : value === null ? 'null' : String(value);
  const truncated = type === 'string' && strVal.length > 80;
  const display = type === 'string'
    ? (strVal === '' ? '(empty)' : truncated ? strVal.slice(0, 80) + '…' : strVal)
    : value === null ? '(nothing)' : type === 'boolean' ? (value ? 'yes' : 'no') : strVal;

  const handleAdd = (e) => {
    e.stopPropagation();
    if (onAddCheck) onAddCheck(field, path, type === 'string' ? value : strVal, type);
  };

  return (
    <span
      style={{ position: 'relative' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* The value itself is the button: the dialog says "click it". */}
      {!readOnly && onAddCheck
        ? <button onClick={handleAdd} style={{ ...valueBtnStyle, color, textDecoration: hovered ? 'underline' : 'none' }} title="Check this value">{display}</button>
        : <span style={{ color }} title={truncated ? strVal : undefined}>{display}</span>}
      {!readOnly && onAddCheck && (
        <button onClick={handleAdd} style={{ ...addBtnStyle, opacity: hovered ? 1 : 0.45 }} title="Check this value">+</button>
      )}
    </span>
  );
}

const valueBtnStyle = { background: 'none', border: 'none', padding: 0, margin: 0, font: 'inherit', cursor: 'pointer', textAlign: 'left' };
const toggleBtnStyle = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '14px', height: '14px',
  background: 'none', border: 'none', color: T.neutral[500], borderRadius: '3px',
  cursor: 'pointer', padding: 0, marginRight: '2px',
  verticalAlign: 'middle',
};

const addBtnStyle = {
  background: chrome.accentSoft, color: chrome.accentText, border: 'none',
  borderRadius: '4px', padding: '0 5px', fontSize: '10px',
  fontWeight: font.weight.bold, cursor: 'pointer', marginLeft: '6px',
  verticalAlign: 'middle', lineHeight: '15px', display: 'inline-block',
};
