import { startMemoryWatchdog } from "../childProcessMemory"
import { buildInspectionMap, type InspectionRepositoryMap } from "./inspectionRepositoryMap"

// read only the selected strings and the previous index
process.once(
	"message",
	async ({
		files: snapshotFiles,
		prior: previousRepositoryMap,
	}: {
		files: Map<string, string>
		prior?: InspectionRepositoryMap
	}) => {
		// enforce the same limit as the static readers
		await startMemoryWatchdog(768 * 1024 * 1024)
		process.send?.(buildInspectionMap(snapshotFiles, previousRepositoryMap))
	},
)
process.on("disconnect", () => process.exit(0))
process.send?.({ status: "ready" })
