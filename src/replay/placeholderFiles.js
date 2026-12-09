// MIRRORED FILE: byte-for-byte the same in replayable/runner/src/engine/ and
// replayable-recorder/src/replay/ (mirrors.test.js in both repos compares them
// when the sibling repo is checked out). Change both copies together.
// `upload` steps record the chosen files' name, MIME type and size but never their bytes.
// Replay puts a small generated file with the recorded name and type on the input so the
// page's change handlers, previews and submit run; the step is reported `warned` because
// the content is not what the user uploaded. The bytes are valid enough for the common
// "is this an image / a PDF" checks. Content is handed out as base64 so the runner can
// make a Buffer of it and the extension a File.
const B64 = {
  // 1x1 transparent PNG
  'image/png': 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  // 1x1 GIF
  'image/gif': 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  // 1x1 baseline JPEG
  'image/jpeg': '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
  // One empty page
  'application/pdf': 'JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PmVuZG9iagozIDAgb2JqPDwvVHlwZS9QYWdlL1BhcmVudCAyIDAgUi9NZWRpYUJveFswIDAgMjAwIDIwMF0+PmVuZG9iagp0cmFpbGVyPDwvUm9vdCAxIDAgUj4+CiUlRU9GCg==',
};
const TEXT = {
  'application/json': '{"placeholder":true}\n',
  'text/csv': 'placeholder\nReplayable placeholder file\n',
  'image/svg+xml': '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>\n',
  'text/html': '<!doctype html><title>placeholder</title>\n',
  'application/xml': '<?xml version="1.0"?><placeholder/>\n',
  'text/xml': '<?xml version="1.0"?><placeholder/>\n',
};
const DEFAULT_TEXT = 'Replayable placeholder file\n';
const BY_EXTENSION = { png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', pdf: 'application/pdf', json: 'application/json', csv: 'text/csv', svg: 'image/svg+xml', html: 'text/html', xml: 'application/xml', txt: 'text/plain' };

// { files: [{ name, type, size }] } from the step's value. Throws on an unreadable spec.
export function parseUploadSpec(value) {
  let spec;
  try { spec = JSON.parse(value || '{}'); } catch { throw new Error('The settings of this upload step cannot be read (its value is not valid JSON)'); }
  const files = Array.isArray(spec?.files) ? spec.files.filter(f => f && typeof f.name === 'string' && f.name) : [];
  if (!files.length) throw new Error('This upload step names no file');
  return files.map(f => ({ name: f.name, type: typeof f.type === 'string' ? f.type : '', size: Number.isFinite(f.size) ? f.size : null, ...(typeof f.text === 'string' ? { text: f.text } : typeof f.base64 === 'string' ? { base64: f.base64 } : {}) }));
}

// A file whose content the step holds itself (`text`, or `base64`): given as it is.
export const hasContent = (file) => typeof file?.text === 'string' || typeof file?.base64 === 'string';
export function fileOf(file) {
  const stand = placeholderFile(file);
  if (!hasContent(file)) return stand;
  if (typeof file.base64 === 'string') return { ...stand, base64: file.base64 };
  const bytes = new TextEncoder().encode(file.text);
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { ...stand, base64: btoa(raw) };
}

// → { name, mimeType, base64 } for one recorded file.
export function placeholderFile(file) {
  const ext = String(file.name).split('.').pop().toLowerCase();
  const mimeType = (file.type || BY_EXTENSION[ext] || 'application/octet-stream').toLowerCase();
  const known = B64[mimeType] ?? B64[BY_EXTENSION[ext]];
  const base64 = known ?? btoa(TEXT[mimeType] ?? TEXT[BY_EXTENSION[ext]] ?? DEFAULT_TEXT);
  return { name: file.name, mimeType, base64 };
}

export function placeholderWarning(files) {
  const names = files.map(f => `"${f.name}"`).join(', ');
  return `${files.length === 1 ? 'A placeholder file was' : 'Placeholder files were'} uploaded for ${names}: the recording does not contain the file contents`;
}
