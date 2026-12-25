// check that single files come out of a NuGet package with requests for parts of its archive
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { type ArchiveEntry, stubFetch, toArchive, toPartResponse } from "./nugetDownloadTestFixtures"
import { openNugetPackage, readPackageVersions } from "./nugetPackageFile"

const PACKAGE_URL = "https://api.nuget.org/v3-flatcontainer/acme.kettle/1.0.0-beta/acme.kettle.1.0.0-beta.nupkg"

// what the archive holds. the path of the library is written as Windows does, and nuget.org escapes some letters
const SPECIFICATION_TEXT = "<package />"
const LIBRARY_BYTES = Buffer.alloc(200_000, "MZ kettle")
const PACKAGE_ENTRIES: ArchiveEntry[] = [
	{ writtenPath: "Acme.Kettle.nuspec", fileContent: Buffer.from(SPECIFICATION_TEXT) },
	{ writtenPath: "lib\\net8.0\\Acme.Kettle.dll", fileContent: LIBRARY_BYTES, isCompressed: true },
	{ writtenPath: "content/read%20me.txt", fileContent: Buffer.from("boil water") },
	{ writtenPath: "content/100%.txt", fileContent: Buffer.from("full") },
]

afterEach(() => {
	mock.restore()
})

test("reads a file of a package without the rest of its archive", async () => {
	const { requestedRanges } = stubPackage(toArchive({ archiveEntries: PACKAGE_ENTRIES }))
	const packageFiles = await openNugetPackage("Acme.Kettle", "1.0.0-Beta")

	// each path has slashes and its own letters
	expect(packageFiles.filePaths).toEqual([
		"Acme.Kettle.nuspec",
		"lib/net8.0/Acme.Kettle.dll",
		"content/read me.txt",
		"content/100%.txt",
	])
	expect((await packageFiles.readFile("Acme.Kettle.nuspec")).toString()).toBe(SPECIFICATION_TEXT)
	expect((await packageFiles.readFile("lib/net8.0/Acme.Kettle.dll")).equals(LIBRARY_BYTES)).toBeTrue()

	// one request for the list and one for each file
	expect(requestedRanges).toHaveLength(3)
	expect(requestedRanges[0]).toBe("bytes=-65557")
	await expect(packageFiles.readFile("lib/net9.0/Acme.Kettle.dll")).rejects.toThrow(
		"holds no lib/net9.0/Acme.Kettle.dll",
	)
})

test("a long list of files takes a second request", async () => {
	const manyEntries = Array.from({ length: 1_000 }, (_, fileNumber) => ({
		writtenPath: `runtimes/${"native-".repeat(10)}${fileNumber}.so`,
		fileContent: Buffer.from(`library ${fileNumber}`),
	}))
	const { requestedRanges } = stubPackage(toArchive({ archiveEntries: manyEntries, archiveComment: "made by hand" }))
	const { filePaths, readFile } = await openNugetPackage("acme.kettle", "1.0.0-beta")

	// the first and the last file are there
	expect(filePaths).toHaveLength(1_000)
	expect(requestedRanges).toHaveLength(2)
	expect((await readFile(filePaths[0] ?? "")).toString()).toBe("library 0")
	expect((await readFile(filePaths[999] ?? "")).toString()).toBe("library 999")
})

test("a mark inside the archive's comment is not the end of the list", async () => {
	const falseEnd = Buffer.alloc(22)
	falseEnd.writeUInt32LE(0x06054b50, 0)
	falseEnd.writeUInt16LE(1, 20)
	stubPackage(toArchive({ archiveEntries: PACKAGE_ENTRIES, archiveComment: falseEnd.toString("latin1") }))
	expect((await openNugetPackage("acme.kettle", "1.0.0-beta")).filePaths).toHaveLength(PACKAGE_ENTRIES.length)
})

test("a file that is no archive and a server that sends the whole package are refused", async () => {
	stubPackage(Buffer.alloc(500, "no archive"))
	await expect(openNugetPackage("acme.kettle", "1.0.0-beta")).rejects.toThrow("holds no list of its files")
	stubFetch(() => new Response("the whole package"))
	await expect(openNugetPackage("acme.kettle", "1.0.0-beta")).rejects.toThrow("returned HTTP 200 for a part")
})

test("lists the versions of a package and tries again after an error", async () => {
	// refuse the first request
	spyOn(Bun, "sleep").mockImplementation(async () => {})
	const requestedUrls: string[] = []
	stubFetch((requestUrl) => {
		requestedUrls.push(requestUrl)
		return requestedUrls.length === 1
			? new Response("busy", { status: 503 })
			: Response.json({ versions: ["1.0.0", "2.0.0"] })
	})

	// both requests ask for the name in lower case
	expect(await readPackageVersions("Acme.Kettle")).toEqual(["1.0.0", "2.0.0"])
	const versionsUrl = "https://api.nuget.org/v3-flatcontainer/acme.kettle/index.json"
	expect(requestedUrls).toEqual([versionsUrl, versionsUrl])
})

/** Returns the requested part of the archive. */
function stubPackage(archiveBytes: Buffer): { requestedRanges: string[] } {
	const requestedRanges: string[] = []

	// note each request before the answer
	stubFetch((requestUrl, requestedRange) => {
		expect(requestUrl).toBe(PACKAGE_URL)
		requestedRanges.push(requestedRange)
		return toPartResponse(archiveBytes, requestedRange)
	})
	return { requestedRanges }
}
