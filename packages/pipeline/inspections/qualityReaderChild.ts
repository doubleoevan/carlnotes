import { startMemoryWatchdog } from "../childProcessMemory"
import { runQualityStaticChecks } from "./qualityStaticChecks"

// receive pinned text over IPC without a checkout or project configuration
process.on("message", async (files: Map<string, string>) => {
	await startMemoryWatchdog(768 * 1024 * 1024)
	process.send?.(runQualityStaticChecks(files))
})
process.on("disconnect", () => process.exit(0))
process.send?.({ status: "ready" })
