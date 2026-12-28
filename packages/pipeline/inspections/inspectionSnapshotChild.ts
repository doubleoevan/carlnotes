// the child process that reads the repository archive of one request from its standard input under a memory watchdog.
// the child writes each complete file to its standard output as the file is read and holds one file at a time
import { endWithParentOnly } from "@carlnotes/server/childProcessRequest"
import { startMemoryCollection, startMemoryWatchdog } from "../childProcessMemory"
import { ArchiveTooLargeError, readArchiveFiles } from "./inspectionArchive"
import type { SnapshotArchiveReply, SnapshotArchiveRequest } from "./prepareInspectionSnapshot"
import { toSnapshotFrame } from "./snapshotStream"

// read the archive this process is sent, and reply
process.on("message", async (request: SnapshotArchiveRequest) => {
	sendReply(await toSnapshotArchiveReply(request))
})

// a process whose starter is gone has nobody to reply to
endWithParentOnly()

// tell the process that started this one that its request can be sent
sendReply({ status: "ready" })

// send one reply to the process that started this one
function sendReply(reply: SnapshotArchiveReply): void {
	process.send?.(reply)
}

// read the archive once the watchdog that ends this process past the request's memory limit is watching
async function toSnapshotArchiveReply(request: SnapshotArchiveRequest): Promise<SnapshotArchiveReply> {
	try {
		await startMemoryWatchdog(request.memoryLimitBytes)
		startMemoryCollection()

		// wait for the pipe after each file. a slow reader slows the archive down
		const snapshotWriter = Bun.stdout.writer()
		for await (const snapshotFile of readArchiveFiles(process.stdin, request)) {
			snapshotWriter.write(toSnapshotFrame(...snapshotFile))
			await snapshotWriter.flush()
		}
		return { status: "read" }
	} catch (error) {
		// an archive past its limits crosses back apart from any other failure
		const reason = error instanceof Error ? error.message : String(error)
		return { status: error instanceof ArchiveTooLargeError ? "tooLarge" : "failed", reason }
	}
}
