import { describe, expect, test } from "bun:test"
import { tmpdir } from "node:os"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { toSnapshotStream } from "./snapshotStream"
import { readStaticChecksInChildProcess } from "./staticChecksReaderProcess"

const securityReaderScript = new URL("./securityReaderChild.ts", import.meta.url)
const sourceFiles = new Map([
	["src/app.ts", "export const app = 1\n"],
	["src/orders.ts", "export const orders = 2\n"],
])

describe("the static checks' child process", () => {
	test("reads every file from its standard input", async () => {
		const securityCandidates = await readStaticChecksInChildProcess<unknown[], { sourceCandidates: unknown[] }>({
			childScriptUrl: securityReaderScript,
			request: { sourceCandidates: [] },
			files: sourceFiles,
			readerName: "Security",
		})
		expect(securityCandidates).toEqual([])
	})

	test("puts a long list of the request back together in order", async () => {
		// more sink calls on one file than one list part holds
		const sourceCandidates = Array.from({ length: 600 }, (_, candidateIndex) => ({
			subject: "inputHandling",
			path: "src/app.ts",
			line: candidateIndex + 1,
			checkName: "unsafeDeserialization",
		}))
		const securityCandidates = await readStaticChecksInChildProcess<unknown[], { sourceCandidates: unknown[] }>({
			childScriptUrl: securityReaderScript,
			request: { sourceCandidates },
			files: sourceFiles,
			readerName: "Security",
		})
		expect(securityCandidates).toEqual(sourceCandidates)
	})

	test("reports no result if the stream ends before its last file", async () => {
		// send the first file alone. the request's file count covers every source file
		const firstFile = [...sourceFiles].slice(0, 1)
		const cutRead = runChildProcessRequest({
			scriptPath: Bun.fileURLToPath(securityReaderScript),
			request: { request: { sourceCandidates: [] }, fileCount: sourceFiles.size, listPartCount: 0 },
			stdin: toSnapshotStream(firstFile),
			env: toChildProcessEnvironment(tmpdir(), []),
			timeLimitMs: 30_000,
			silent: true,
			toResult: (childReply: unknown) => childReply,
			toTimeLimitError: () => new Error("the reader ran out of time"),
			toExitError: ({ exitCode }) => new Error(`the reader stopped with ${exitCode}`),
		})
		await expect(cutRead).rejects.toThrow("the reader stopped with 1")
	})
})
