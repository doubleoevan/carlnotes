// the inspection worker hash: the files that the inspection worker loads from its entry, and which changes to the
// repository change the hash
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { findInspectionWorkerClosure, readInspectionWorkerHash } from "./inspectionWorkerHash"

// the repository root, two folders above this file
const REPOSITORY_ROOT = join(import.meta.dir, "..", "..")

test("the closure holds the inspection workflow, its child scripts, and its prompts, and no scan or film activity", () => {
	const closure = findInspectionWorkerClosure()

	// an Inspection's workflows, the child process scripts, the source reader's binary and a finder prompt.
	// a literal url loads each child process script and the source reader's binary
	for (const inspectionPath of [
		"apps/worker/workflows/runInspection.ts",
		"apps/worker/workflows/recordInspectionPodcastEpisode.ts",
		"packages/pipeline/inspections/inspectionSnapshotChild.ts",
		"packages/pipeline/inspections/qualityReaderChild.ts",
		"packages/pipeline/inspections/securityReaderChild.ts",
		"crates/source-reader/target/release/source-reader",
		"packages/models/prompts/continue-inspection-subject.md",
	]) {
		expect(closure).toContain(inspectionPath)
	}

	// the scan and film activities load only in their own queue groups
	expect(closure).not.toContain("apps/worker/workflows/runTopicScanActivities.ts")
	expect(closure).not.toContain("apps/worker/workflows/renderTopicVideoActivities.ts")
	expect(closure).not.toContain("apps/worker/mainWorkers.ts")
})

// a reader that changes one file's bytes stands in for a commit that changes that file
test("the hash changes with a closure file, the lockfile, or the migrations journal, and not with a web component", () => {
	const unchangedHash = readInspectionWorkerHash()
	const readChangedHash = (changedPath: string): string =>
		readInspectionWorkerHash({
			readHashedFile: (path) =>
				path === join(REPOSITORY_ROOT, changedPath)
					? Buffer.concat([readFileSync(path), Buffer.from("\n")])
					: readFileSync(path),
		})

	// the same files hash the same
	expect(readInspectionWorkerHash()).toBe(unchangedHash)

	// each file the inspection worker runs or installs from changes the hash
	for (const changedPath of [
		"packages/pipeline/inspections/inspectionFinder.ts",
		"crates/source-reader/target/release/source-reader",
		"bun.lock",
		"packages/db/migrations/meta/_journal.json",
	]) {
		expect(readChangedHash(changedPath)).not.toBe(unchangedHash)
	}

	// a web component is outside the closure
	expect(readChangedHash("apps/web/src/components/inspection/FixPromptButton.tsx")).toBe(unchangedHash)
})

test("the hash changes if an encryption key is added or removed, and not if a key's bytes change under its id", () => {
	// two 32 byte keys, base64
	const restoreEnvSettings = saveEnvSettings(["ENCRYPTION_KEYS", "CHAT_TEXT_KEY"])
	const firstKey = Buffer.alloc(32, 1).toString("base64")
	const secondKey = Buffer.alloc(32, 2).toString("base64")
	try {
		// key 1 alone, then key 1 under other bytes, which keeps the hash
		Bun.env.ENCRYPTION_KEYS = `1:${firstKey}`
		const oneKeyHash = readInspectionWorkerHash()
		Bun.env.ENCRYPTION_KEYS = `1:${secondKey}`
		expect(readInspectionWorkerHash()).toBe(oneKeyHash)

		// key 2 put first, then key 1 removed, each of which changes the hash
		Bun.env.ENCRYPTION_KEYS = `2:${secondKey},1:${firstKey}`
		const twoKeyHash = readInspectionWorkerHash()
		expect(twoKeyHash).not.toBe(oneKeyHash)
		Bun.env.ENCRYPTION_KEYS = `2:${secondKey}`
		expect(readInspectionWorkerHash()).not.toBe(twoKeyHash)
	} finally {
		// the env put back
		restoreEnvSettings()
	}
})
