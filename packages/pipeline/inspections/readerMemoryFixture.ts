import type { SourceReaderRequest } from "@carlnotes/contracts/sourceReader"

// hold the pages until the parent has sampled the whole process tree
process.once("message", async () => {
	// the request's first path names the scenario
	const [requestLine = ""] = (await Bun.stdin.text()).split("\n")
	const { paths }: SourceReaderRequest = JSON.parse(requestLine)
	const [scenario, helperPidPath] = paths

	// wait for the parent to stop the fixture
	if (scenario === "timeout") {
		setTimeout(() => process.exit(1), 10000)
		return
	}

	// leave a long-running helper behind an unexpectedly exiting reader
	if (scenario === "orphan" && helperPidPath) {
		const orphanedHelper = Bun.spawn([process.execPath, "-e", "await Bun.sleep(10000)"])
		await Bun.write(helperPidPath, String(orphanedHelper.pid))
		process.exit(1)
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
