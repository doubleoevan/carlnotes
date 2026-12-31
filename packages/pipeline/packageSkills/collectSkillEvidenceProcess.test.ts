// tests for a collection in a child process: a failure, a long collection and an ended run each reject. no test sends a
// request, because the package's name is refused first
import { expect, test } from "bun:test"
import type { SkillEvidenceRequest } from "./collectSkillEvidence"
import { collectSkillEvidenceInChildProcess } from "./collectSkillEvidenceProcess"

// a request that fails before the registry is asked, because a stored npm package has no prefix
const INVALID_PACKAGE_REQUEST: SkillEvidenceRequest = { kind: "scan", packageName: "npm:hono", scanFindingUrls: [] }

test("a collection that fails in the child process rejects with its reason", async () => {
	const collection = collectSkillEvidenceInChildProcess(INVALID_PACKAGE_REQUEST, new AbortController().signal)
	await expect(collection).rejects.toThrow("Noncanonical package key")
}, 30_000)

test("a collection past its time limit is stopped and rejects", async () => {
	const collection = collectSkillEvidenceInChildProcess(INVALID_PACKAGE_REQUEST, new AbortController().signal, 1)
	await expect(collection).rejects.toThrow("were not collected within 1 ms")
}, 30_000)

test("a run that ends stops its collection", async () => {
	const runEnd = new AbortController()
	const collection = collectSkillEvidenceInChildProcess(INVALID_PACKAGE_REQUEST, runEnd.signal)
	runEnd.abort(new Error("the lease was lost"))
	await expect(collection).rejects.toThrow("the run ended before the package's guides were collected")

	// a run that has already ended starts none
	const lateCollection = collectSkillEvidenceInChildProcess(INVALID_PACKAGE_REQUEST, runEnd.signal)
	await expect(lateCollection).rejects.toThrow("the lease was lost")
}, 30_000)
