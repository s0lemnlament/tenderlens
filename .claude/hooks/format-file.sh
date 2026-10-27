#!/bin/bash
# After Claude edits a file, format it with Prettier so style never needs a review comment.
file=$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).tool_input.file_path||"")}catch{}})')
case "$file" in
  *.ts|*.tsx|*.js|*.mjs|*.json|*.css|*.md)
    cd "$CLAUDE_PROJECT_DIR" && npx --no-install prettier --write --log-level silent "$file" 2>/dev/null
    ;;
esac
exit 0
