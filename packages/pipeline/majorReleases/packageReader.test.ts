import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { createPackageReader, MakerPageError } from "./packageReader"

afterEach(() => mock.restore())

test("the third package in a row that fails ends the read, and a package that works starts the count again", async () => {
	spyOn(console, "warn").mockImplementation(() => {})
	const readPackage = createPackageReader()
	const failRead = (): Promise<never> => Promise.reject(new Error("GitHub is down"))
	expect(await readPackage("kettle-1", failRead)).toBeUndefined()
	expect(await readPackage("kettle-2", failRead)).toBeUndefined()
	expect(await readPackage("kettle-3", async () => "notes")).toBe("notes")

	// the count starts at the next failure
	expect(await readPackage("kettle-4", failRead)).toBeUndefined()
	expect(await readPackage("kettle-5", failRead)).toBeUndefined()
	await expect(readPackage("kettle-6", failRead)).rejects.toThrow("GitHub is down")
})

test("dead links of the makers never end the read", async () => {
	spyOn(console, "warn").mockImplementation(() => {})
	const readPackage = createPackageReader()
	for (const packageKey of ["kettle-1", "kettle-2", "kettle-3", "kettle-4"]) {
		const readPackageResult = await readPackage(packageKey, () =>
			Promise.reject(new MakerPageError("http://10.0.0.1/", new Error("internal address"))),
		)
		expect(readPackageResult).toBeUndefined()
	}
})

test("a package that takes too long is skipped, and a stopped Scan reads no further package", async () => {
	spyOn(console, "warn").mockImplementation(() => {})

	// the time limit of the first package is over at once
	const timeoutSpy = spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort(new Error("too long")))
	const scanController = new AbortController()
	const readPackage = createPackageReader(scanController.signal)
	const readNotes = async (signal: AbortSignal): Promise<string> => {
		signal.throwIfAborted()
		return "notes"
	}

	// each package has a limit of its own
	expect(await readPackage("go:acme.dev/kettle", readNotes)).toBeUndefined()
	expect(await readPackage("go:acme.dev/teapot", readNotes)).toBe("notes")
	expect(timeoutSpy).toHaveBeenCalledWith(120_000)

	// the reason of the stop reaches the caller
	scanController.abort(new Error("the Scan stopped"))
	await expect(readPackage("go:acme.dev/saucer", readNotes)).rejects.toThrow("the Scan stopped")
})
