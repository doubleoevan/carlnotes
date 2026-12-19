#!/bin/bash
# Measure the children of a read on each pinned repository, one command at a time, from the repo root.
# usage: run-children.sh <repositories-dir> <output-dir>. it appends to the folder's log and overwrites no result
set -u
repositories_dir="$1"
output_dir="$2"
log_file="$output_dir/run-log.txt"

# run one benchmark into a file of its own
measure() {
	local repository="$1" kind="$2" mode="$3"
	shift 3
	local output_file="$output_dir/$repository.$kind.$mode.runs-5.json"
	if [ -e "$output_file" ]; then
		echo "run-children.sh: $output_file exists. name another folder" >&2
		exit 1
	fi
	local started_at
	started_at=$(date +%s)
	bun run benchmark:inspection-reader --path "$repositories_dir/$repository" --kind "$kind" --runs 5 --json "$@" \
		> "$output_file" 2>> "$log_file"
	echo "$repository $kind $mode runs-5 exit=$? seconds=$(( $(date +%s) - started_at ))" >> "$log_file"
}

for repository in carlnotes temporal-sdk-typescript vscode; do
	for kind in quality security upgrades; do
		measure "$repository" "$kind" static-checks --static-checks
	done
	measure "$repository" performance snapshot-child --snapshot-child
	measure "$repository" performance slots-2 --slots 2 --snapshot-child --static-checks
done
echo "children done" >> "$log_file"
