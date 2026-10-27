#!/bin/bash
# Before Claude finishes a turn, run the typecheck. On errors, exit 2 sends them back
# to Claude and it keeps working until they are fixed (once per turn, to avoid loops).
input=$(cat)
if echo "$input" | grep -q '"stop_hook_active":true'; then exit 0; fi
cd "$CLAUDE_PROJECT_DIR" || exit 0
# Skip when no TypeScript changed since the last commit.
if [ -z "$(git status --porcelain -- '*.ts' '*.tsx' 2>/dev/null)" ]; then exit 0; fi
if ! out=$(npm run --silent typecheck 2>&1); then
  echo "Typecheck failed. Fix these errors before finishing:" >&2
  echo "$out" | head -40 >&2
  exit 2
fi
exit 0
