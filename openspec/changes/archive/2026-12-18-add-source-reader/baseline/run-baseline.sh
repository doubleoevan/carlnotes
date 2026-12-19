#!/bin/bash
# Run the read benchmark on each pinned repository, one command at a time, from the repo root.
# usage: run-baseline.sh <repositories-dir> <output-dir>. each run set takes a folder of its own and overwrites nothing
set -u
repositories_dir="$1"
output_dir="$2"
log_file="$output_dir/run-log.txt"
if [ -e "$log_file" ]; then
	echo "run-baseline.sh: $output_dir already holds a run. name another folder" >&2
	exit 1
fi
: > "$log_file"
for repository in carlnotes temporal-sdk-typescript vscode; do
	for kind in performance quality security upgrades; do
		started_at=$(date +%s)
		bun run benchmark:inspection-reader --path "$repositories_dir/$repository" --kind "$kind" --runs 5 --json \
			> "$output_dir/$repository.$kind.runs-5.json" 2>> "$log_file"
		echo "$repository $kind runs-5 exit=$? seconds=$(( $(date +%s) - started_at ))" >> "$log_file"
	done
	started_at=$(date +%s)
	bun run benchmark:inspection-reader --path "$repositories_dir/$repository" --scaled --json \
		> "$output_dir/$repository.performance.scaled.json" 2>> "$log_file"
	echo "$repository performance scaled exit=$? seconds=$(( $(date +%s) - started_at ))" >> "$log_file"
done
echo "done" >> "$log_file"
