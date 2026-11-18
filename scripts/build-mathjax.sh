#!/usr/bin/env bash
# Rebuilds the MathJax bundle the assistant's PDF writer typesets formulas
# with: supabase/functions/assistant-chat/outside/mathjax/mathjax.bundle.js,
# from entry.js next to it. MathJax 3's own modules and TeX font data, nothing
# else of the npm package (the whole package would add ~40 MB to the function).
#
#   scripts/build-mathjax.sh
set -euo pipefail
cd "$(dirname "$0")/.."

MATHJAX_VERSION=3.2.2
ESBUILD_VERSION=0.25.10
DIR=supabase/functions/assistant-chat/outside/mathjax
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

cp "$DIR/entry.js" "$WORK/entry.js"
(
  cd "$WORK"
  npm init -y >/dev/null
  npm install --no-audit --no-fund "mathjax-full@$MATHJAX_VERSION" "esbuild@$ESBUILD_VERSION" >/dev/null
  ./node_modules/.bin/esbuild entry.js --bundle --format=esm --platform=neutral --minify \
    --legal-comments=eof --main-fields=module,main --outfile=bundle.js
)
{
  echo '// @ts-self-types="./mathjax.bundle.d.ts"'
  echo "// MathJax $MATHJAX_VERSION (Apache-2.0, https://www.mathjax.org) bundled from entry.js by"
  echo '// scripts/build-mathjax.sh. Generated: do not edit; rebuild instead.'
  cat "$WORK/bundle.js"
} > "$DIR/mathjax.bundle.js"
echo "✓ $DIR/mathjax.bundle.js ($(wc -c < "$DIR/mathjax.bundle.js") bytes)"
