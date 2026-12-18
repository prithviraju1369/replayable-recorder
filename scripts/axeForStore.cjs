// The copy of axe-core the recorder ships (dist/vendor/axe.js): the library's own readable
// file, not its minified one, with ONE part taken out.
//
// Why: the Chrome Web Store refuses a package that holds this part of axe.min.js ("Code
// Readability Requirements": "The extension is trying to create a hidden iframe,
// dynamically builds a script, and injects it into the iframe"). It is core-js's
// stand-in for Object.create in browsers that lack it (Internet Explorer 8): an ActiveX
// document, or a hidden iframe written with a script tag. Chrome has Object.create, so
// the stand-in never ran; here it is replaced by Object.create itself.
//
// axe-core is MPL-2.0: a changed file is shipped in readable form with a note of the
// change (scripts/axe-core-CHANGES.txt goes into the package beside it). An upgrade of
// axe-core that moves this code makes the build fail here, on purpose.
const START = "      var GT = '>';\n      var LT = '<';\n      var PROTOTYPE = 'prototype';\n      var SCRIPT = 'script';\n      var IE_PROTO = sharedKey('IE_PROTO');\n";
const END = "        return Properties === void 0 ? result : definePropertiesModule.f(result, Properties);\n      };\n";
const REPLACEMENT = [
  "      // Changed for the Replayable Recorder: core-js's stand-in for Object.create in browsers",
  "      // that lack it (an ActiveX document, or a hidden iframe written with a script tag) is",
  "      // taken out. Chrome has Object.create. See axe-core-CHANGES.txt beside this file.",
  "      var IE_PROTO = sharedKey('IE_PROTO');",
  "      hiddenKeys[IE_PROTO] = true;",
  "      module.exports = Object.create;",
  '',
].join('\n');

// What must not be in anything the recorder ships: the signs of that stand-in.
const FORBIDDEN = [/ActiveXObject/, /htmlfile/, /document\.F\s*=\s*Object/, /['"]java['"]\s*\+/, /NullProtoObject/];

function readableAxe(source) {
  const text = String(source);
  const from = text.indexOf(START);
  const to = text.indexOf(END, from);
  if (from < 0 || to < 0 || text.indexOf(START, from + 1) >= 0) throw new Error('axe-core has changed: the Object.create stand-in is not where scripts/axeForStore.cjs expects it');
  const taken = text.slice(from, to + END.length);
  for (const sign of ['NullProtoObjectViaIFrame', "new ActiveXObject('htmlfile')", 'module.exports = Object.create || function create(O, Properties)']) {
    if (!taken.includes(sign)) throw new Error(`axe-core has changed: "${sign}" is not in the part scripts/axeForStore.cjs takes out`);
  }
  const out = text.slice(0, from) + REPLACEMENT + text.slice(to + END.length);
  const left = FORBIDDEN.filter(re => re.test(out));
  if (left.length) throw new Error(`axe-core still holds ${left.join(', ')} after the change`);
  return out;
}

module.exports = { readableAxe, FORBIDDEN };
