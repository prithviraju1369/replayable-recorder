#!/usr/bin/env bash
set -euo pipefail

VERSION=$(node -p "require('./package.json').version")
OUT="replayable-recorder-v${VERSION}.zip"

rm -f "$OUT"
cd dist
zip -r "../$OUT" . -x '*.map'
cd ..

echo "Packaged: $OUT"
