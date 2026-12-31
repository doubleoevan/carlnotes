// collects a job's guide sections in a child process of its own. one hostile documentation page can take minutes to
// search for links, and in the worker's own process that would stall every Scan. the memory of a large registry record
// goes back to the system when the child process exits
import { tmpdir } from "node:os"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import type { SkillEvidenceRequest, SkillJobEvidence } from "./collectSkillEvidence"

// the child process's script
const CHILD_PROCESS_PATH = Bun.fileURLToPath(new URL("./collectSkillEvidenceChild.ts", import.meta.url))

// the settings that a collection reads: GitHub's token, and the Redis that paces the requests to a registry across
// every process
const CHILD_PROCESS_SETTING_NAMES = ["GITHUB_PUBLIC_TOKEN", "REDIS_URL"]

// how long one collection may take before its child process is stopped. 20 packages took 1 to 14 seconds each
const COLLECTION_TIME_LIMIT_MS = 3 * MINUTE_MS

// what the child process replies: it collected the evidence, or the collection failed
type CollectionReply =
	| { status: "collected"; skillJobEvidence: SkillJobEvidence }
	| { status: "failed"; reason: string }

/**
 * Collects the guide sections that a job can read as collectSkillEvidence does, in a child process that stops with the
 * run's signal. Throws an error if the collection fails or passes its time limit.
 */
export async function collectSkillEvidenceInChildProcess(
	skillEvidenceRequest: SkillEvidenceRequest,
	signal: AbortSignal,
	timeLimitMs = COLLECTION_TIME_LIMIT_MS,
): Promise<SkillJobEvidence> {
	signal.throwIfAborted()
	return runChildProcessRequest({
		scriptPath: CHILD_PROCESS_PATH,
		request: skillEvidenceRequest,
		env: toChildProcessEnvironment(tmpdir(), CHILD_PROCESS_SETTING_NAMES),
		timeLimitMs,
		toResult: (collectionReply: CollectionReply) => {
			if (collectionReply.status === "failed") {
				throw new Error(collectionReply.reason)
			}
			return collectionReply.skillJobEvidence
		},
		toTimeLimitError: () => new Error(`the package's guides were not collected within ${timeLimitMs} ms`),
		toExitError: ({ exitCode }) =>
			signal.aborted
				? new Error("the run ended before the package's guides were collected", { cause: signal.reason })
				: new Error(`the guide collection's child process exited with code ${exitCode}`),
		afterSpawn: (childProcess) => signal.addEventListener("abort", () => childProcess.kill("SIGKILL"), { once: true }),
	})
}
