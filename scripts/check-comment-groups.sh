#!/usr/bin/env bash
set -euo pipefail

# keep the hook's explicit file interface and batch full scans in one process
case "${1:-}" in
  --all) git ls-files -z --cached --others --exclude-standard -- '*.ts' '*.rs' | bun scripts/check-comment-groups.ts --stdin --report ;;
  "") echo "comment-groups: expected a file path" >&2; exit 2 ;;
  *) exec bun scripts/check-comment-groups.ts "$@" ;;
esac
