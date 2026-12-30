// the reader child runs the source reader on its own standard input and output and sends back how the binary ended.
// the parent streams in the request and the snapshot and reads the result. this process holds no file or result
import { endWithParentOnly } from "@carlnotes/server/childProcessRequest"
import type { SourceReaderReply } from "./sourceReader"

// the binary that the parent asks this process to start
export type InspectionMapChildRequest = { binaryPath: string }

// run the binary once and exit when the parent disconnects
process.once("message", async (childRequest: InspectionMapChildRequest) => {
	process.send?.(await runSourceReader(childRequest))
})
endWithParentOnly()
process.send?.({ status: "ready" })

// the binary reads this process's standard input and writes this process's standard output itself
async function runSourceReader({ binaryPath }: InspectionMapChildRequest): Promise<SourceReaderReply> {
	try {
		const sourceReader = Bun.spawn([binaryPath], { stdio: ["inherit", "inherit", "pipe"], env: {} })
		const [errorText, exitCode] = await Promise.all([new Response(sourceReader.stderr).text(), sourceReader.exited])
		return { exitCode, errorText }
	} catch (error) {
		// Leave exit-code handling and the contract schemas in the parent to keep this child small.
		const errorText = error instanceof Error ? error.message : String(error)
		return { exitCode: null, errorText }
	}
}
