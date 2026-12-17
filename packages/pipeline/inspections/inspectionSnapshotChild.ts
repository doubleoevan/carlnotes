// the child process that reads one repository archive. it takes the archive on its standard input and one request
// from the process that started it, reads the archive under a memory watchdog, and sends each complete file as it is read
import { startMemoryCollection, startMemoryWatchdog } from "../childProcessMemory"
import { ArchiveTooLargeError, readArchiveFiles } from "./inspectionArchive"
import type { SnapshotArchiveReply, SnapshotArchiveRequest } from "./prepareInspectionSnapshot"

// read the archive this process is sent, and reply
process.on("message", async (request: SnapshotArchiveRequest) => {
	sendReply(await toSnapshotArchiveReply(request))
})

// a process whose starter is gone has nobody to reply to
process.on("disconnect", () => process.exit(0))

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
		await readArchiveFiles(process.stdin, request, (path, text) => process.send?.({ status: "file", path, text }))
		return { status: "read" }
	} catch (error) {
		// an archive past its limits crosses back apart from any other failure
		const reason = error instanceof Error ? error.message : String(error)
		return { status: error instanceof ArchiveTooLargeError ? "tooLarge" : "failed", reason }
	}
}
