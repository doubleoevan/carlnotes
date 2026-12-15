import { buildInspectionMap } from "./inspectionRepositoryMap"

// hold the pages until the parent has sampled the whole process tree
process.once("message", async ({ files: fixtureFiles }: { files: Map<string, string> }) => {
	// return an invalid payload or wait for the parent to stop the fixture
	if (fixtureFiles.has("invalid")) {
		process.send?.({ version: 1, files: [] })
		return
	}
	if (fixtureFiles.has("timeout")) {
		setTimeout(() => process.exit(1), 10000)
		return
	}

	// leave a long-running helper behind an unexpectedly exiting reader
	const helperPidPath = fixtureFiles.get("orphan")
	if (helperPidPath) {
		const orphanedHelper = Bun.spawn([process.execPath, "-e", "await Bun.sleep(10000)"])
		await Bun.write(helperPidPath, String(orphanedHelper.pid))
		process.exit(1)
	}

	// omit the hash from an otherwise complete map
	if (fixtureFiles.has("incomplete")) {
		const repositoryMap = buildInspectionMap(fixtureFiles)
		process.send?.({
			...repositoryMap,
			files: repositoryMap.files.map(({ hash: fileHash, ...entryWithoutHash }) => entryWithoutHash),
		})
		return
	}

	// report a failed entry separately from the map without altering its structure
	if (fixtureFiles.has("failed.ts")) {
		const failedPaths = fixtureFiles.get("failed.ts")?.split(",")
		process.send?.({ ...buildInspectionMap(fixtureFiles), failedPaths })
		return
	}

	// touch every page and keep it alive
	const allocatingGrandchild = Bun.spawn([
		process.execPath,
		"-e",
		"const data=Buffer.alloc(64*1024*1024,13);setTimeout(()=>process.exit(data[0]===13?0:1),600)",
	])
	process.send?.({ status: "progress", filesCompleted: 2 })
	await allocatingGrandchild.exited
	process.kill(process.pid, "SIGKILL")
})
process.send?.({ status: "ready" })
