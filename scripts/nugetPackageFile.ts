// read single files out of a NuGet package on nuget.org. a package is a zip archive, and nuget.org answers requests for
// a part of it, so a package with large native libraries costs no more than its assemblies

import { inflateRawSync } from "node:zlib"
import { runWithRetries } from "@carlnotes/server/retry"
import { z } from "zod"

const PACKAGE_FILES_URL = "https://api.nuget.org/v3-flatcontainer"

// the marks that start the parts of a zip archive
const LIST_END_MARK = 0x06054b50
const LISTED_FILE_MARK = 0x02014b50

// the end of the archive holds the list of its files, 22 bytes about the list and a comment of at most 65,535 bytes. a
// longer list takes a second request
const LIST_END_BYTES = 22
const FIRST_READ_BYTES = LIST_END_BYTES + 65_535

// the longest name and extra fields that stand between a file's header and its content
const LOCAL_HEADER_BYTES = 30
const LOCAL_HEADER_EXTRA_BYTES = 1024

const versionListSchema = z.object({ versions: z.array(z.string()) })

type PackageFile = { filePath: string; isCompressed: boolean; compressedSize: number; headerStart: number }

/** The files of one package version. */
export type NugetPackageFiles = {
	filePaths: string[]
	readFile: (filePath: string) => Promise<Buffer>
}

/**
 * Lists every version of a package that nuget.org holds.
 */
export async function readPackageVersions(packageName: string): Promise<string[]> {
	const versionsResponse = await fetchWithRetries(`${PACKAGE_FILES_URL}/${packageName.toLowerCase()}/index.json`)
	return versionListSchema.parse(await versionsResponse.json()).versions
}

/**
 * Opens a package version by the list of its files. Each file is read on its own.
 */
export async function openNugetPackage(packageName: string, packageVersion: string): Promise<NugetPackageFiles> {
	const [lowerCaseName, lowerCaseVersion] = [packageName.toLowerCase(), packageVersion.toLowerCase()]
	const packageUrl = `${PACKAGE_FILES_URL}/${lowerCaseName}/${lowerCaseVersion}/${lowerCaseName}.${lowerCaseVersion}.nupkg`
	const packageFiles = new Map(
		(await listPackageFiles(packageUrl)).map((packageFile) => [packageFile.filePath, packageFile]),
	)
	return {
		filePaths: [...packageFiles.keys()],
		readFile: async (filePath) => {
			const packageFile = packageFiles.get(filePath)
			if (!packageFile) {
				throw new Error(`${packageUrl} holds no ${filePath}`)
			}
			return readPackageFile(packageUrl, packageFile)
		},
	}
}

async function readPackageFile(packageUrl: string, packageFile: PackageFile): Promise<Buffer> {
	// the length of the local header is known only after it was read
	const { headerStart, compressedSize, isCompressed } = packageFile
	const readEnd = headerStart + LOCAL_HEADER_BYTES + LOCAL_HEADER_EXTRA_BYTES + compressedSize
	const { rangeBytes } = await readPackageRange(packageUrl, `${headerStart}-${readEnd}`)

	// a header that is longer than expected leaves too little of the content
	const contentStart = LOCAL_HEADER_BYTES + rangeBytes.readUInt16LE(26) + rangeBytes.readUInt16LE(28)
	const storedContent = rangeBytes.subarray(contentStart, contentStart + compressedSize)
	if (storedContent.length < compressedSize) {
		throw new Error(`The header of ${packageFile.filePath} in ${packageUrl} is longer than expected`)
	}
	return isCompressed ? inflateRawSync(storedContent) : storedContent
}

async function listPackageFiles(packageUrl: string): Promise<PackageFile[]> {
	const { rangeBytes: lastBytes, totalBytes } = await readPackageRange(packageUrl, `-${FIRST_READ_BYTES}`)
	const fileListEnd = findListEnd(lastBytes)
	const [fileListSize, fileListStart] = [
		lastBytes.readUInt32LE(fileListEnd + 12),
		lastBytes.readUInt32LE(fileListEnd + 16),
	]

	// the list can start before the bytes that were read
	const readStart = totalBytes - lastBytes.length
	const fileListBytes =
		fileListStart >= readStart
			? lastBytes.subarray(fileListStart - readStart, fileListEnd)
			: (await readPackageRange(packageUrl, `${fileListStart}-${fileListStart + fileListSize - 1}`)).rangeBytes
	return parseFileList(fileListBytes)
}

// a comment can follow the list's end and hold the same mark. only after the true end the length of the comment fits
function findListEnd(lastBytes: Buffer): number {
	for (let markPosition = lastBytes.length - LIST_END_BYTES; markPosition >= 0; markPosition--) {
		const commentStart = markPosition + LIST_END_BYTES
		const commentEnd = commentStart + lastBytes.readUInt16LE(commentStart - 2)
		if (lastBytes.readUInt32LE(markPosition) === LIST_END_MARK && commentEnd === lastBytes.length) {
			return markPosition
		}
	}

	// every package has a list, so a file without one is no package
	throw new Error("The package holds no list of its files")
}

function parseFileList(fileListBytes: Buffer): PackageFile[] {
	// each entry of the list has 46 bytes and then the name of the file
	const packageFiles: PackageFile[] = []
	let filePosition = 0
	while (filePosition + 46 <= fileListBytes.length && fileListBytes.readUInt32LE(filePosition) === LISTED_FILE_MARK) {
		const filePathEnd = filePosition + 46 + fileListBytes.readUInt16LE(filePosition + 28)
		packageFiles.push({
			filePath: toFilePath(fileListBytes.toString("utf8", filePosition + 46, filePathEnd)),
			isCompressed: fileListBytes.readUInt16LE(filePosition + 10) !== 0,
			compressedSize: fileListBytes.readUInt32LE(filePosition + 20),
			headerStart: fileListBytes.readUInt32LE(filePosition + 42),
		})

		// two more fields can follow the name
		filePosition =
			filePathEnd + fileListBytes.readUInt16LE(filePosition + 30) + fileListBytes.readUInt16LE(filePosition + 32)
	}
	return packageFiles
}

// a package made on Windows can separate folders with a backslash, and nuget.org escapes some letters. a percent sign can
// stand for itself too
function toFilePath(writtenPath: string): string {
	const filePath = writtenPath.replaceAll("\\", "/")
	try {
		return decodeURIComponent(filePath)
	} catch {
		return filePath
	}
}

async function readPackageRange(
	packageUrl: string,
	byteRange: string,
): Promise<{ rangeBytes: Buffer; totalBytes: number }> {
	// a server that ignores the range sends the whole package
	const rangeResponse = await fetchWithRetries(packageUrl, { range: `bytes=${byteRange}` })
	if (rangeResponse.status !== 206) {
		await rangeResponse.body?.cancel()
		throw new Error(`${packageUrl} returned HTTP ${rangeResponse.status} for a part of the package`)
	}
	const rangeBytes = Buffer.from(await rangeResponse.arrayBuffer())
	return {
		rangeBytes,
		totalBytes: Number(rangeResponse.headers.get("content-range")?.split("/")[1] ?? rangeBytes.length),
	}
}

function fetchWithRetries(requestUrl: string, requestHeaders?: Record<string, string>): Promise<Response> {
	return runWithRetries({
		attempts: 4,
		delayMs: 2_000,
		runAttempt: async () => {
			const fileResponse = await fetch(requestUrl, { headers: requestHeaders })
			if (!fileResponse.ok) {
				throw new Error(`${requestUrl} returned HTTP ${fileResponse.status}`)
			}
			return fileResponse
		},
	})
}
