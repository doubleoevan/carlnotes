// read a Go module's versions, release times and go.mod from the public Go module proxy
import { readBoundedBody } from "@carlnotes/server/publicFetch"
import { z } from "zod"
import { fetchRegistryResponse } from "./packageRegistryFetch"

const GO_MODULE_PROXY_URL = "https://proxy.golang.org"

// a host with a dot, then folders. the proxy refuses anything else
const MODULE_PATH_PATTERN = /^[a-z0-9][a-z0-9.-]*\.[a-z0-9-]+(?:\/[\w~-][\w.~-]*)*$/i
const MODULE_VERSION_PATTERN = /^v\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+incompatible)?$/

// a module with thousands of versions lists them in well under a megabyte
const MAX_RESPONSE_BYTES = 4_000_000

const goModuleRelease = z.object({
	Version: z.string().regex(MODULE_VERSION_PATTERN),
	Time: z.string(),
	// the proxy leaves the origin out of each release that the proxy stored before recording origins
	Origin: z.object({ URL: z.string().optional(), Ref: z.string().optional(), Hash: z.string().optional() }).optional(),
})

// a release with the repository and the tag that the release was built from
export type GoModuleRelease = {
	version: string
	publishedAt: string
	repositoryUrl?: string
	tagName?: string
	commitSha?: string
}

// what a release's go.mod says about the module
export type GoModFile = {
	goVersion?: string
	// the author's message if the whole module is deprecated
	deprecated?: string
	// the first and last version of each range that the module's author took back
	retractedRanges: [string, string][]
}

export class GoModuleProxyError extends Error {
	constructor(readonly status: number) {
		super("Go module metadata unavailable")
	}
}

/**
 * Checks whether an error says that the proxy does not know a module.
 */
export function isUnknownGoModule(error: unknown): boolean {
	return error instanceof GoModuleProxyError && (error.status === 404 || error.status === 410)
}

/**
 * Lists a module's tagged versions, the earliest first. A module with no tags has none.
 */
export async function readGoModuleVersions(modulePath: string): Promise<string[]> {
	const listText = await readProxyText(modulePath, "@v/list")
	return listText
		.split("\n")
		.map((line) => line.trim())
		.filter((version) => MODULE_VERSION_PATTERN.test(version))
		.sort(Bun.semver.order)
}

/**
 * Reads one release, or the latest release if no version is named.
 */
export async function readGoModuleRelease(modulePath: string, version?: string): Promise<GoModuleRelease> {
	const releasePath = version ? `@v/${toEscapedVersion(version)}.info` : "@latest"
	const moduleRelease = goModuleRelease.parse(JSON.parse(await readProxyText(modulePath, releasePath)))
	return {
		version: moduleRelease.Version,
		publishedAt: moduleRelease.Time,
		repositoryUrl: moduleRelease.Origin?.URL,
		tagName: moduleRelease.Origin?.Ref?.match(/^refs\/tags\/(.+)$/)?.[1],
		commitSha: moduleRelease.Origin?.Hash,
	}
}

/**
 * Reads the go.mod that a release was published with.
 */
export async function readGoModFile(modulePath: string, version: string): Promise<GoModFile> {
	return parseGoModFile(await readProxyText(modulePath, `@v/${toEscapedVersion(version)}.mod`))
}

async function readProxyText(modulePath: string, resourcePath: string): Promise<string> {
	if (!MODULE_PATH_PATTERN.test(modulePath)) {
		throw new Error("The module path is not one the proxy can look up")
	}

	// every read is of a public name. no read follows a redirect
	const moduleUrl = `${GO_MODULE_PROXY_URL}/${toEscaped(modulePath)}/${resourcePath}`
	const registryResponse = await fetchRegistryResponse(moduleUrl)
	if (!registryResponse.ok) {
		await registryResponse.body?.cancel()
		throw new GoModuleProxyError(registryResponse.status)
	}
	return readBoundedBody({ response: registryResponse, label: moduleUrl, maxBytes: MAX_RESPONSE_BYTES })
}

function toEscapedVersion(version: string): string {
	if (!MODULE_VERSION_PATTERN.test(version)) {
		throw new Error("The module version is not one the proxy can look up")
	}
	return toEscaped(version)
}

// the proxy writes a capital letter as an exclamation mark and the small letter
function toEscaped(text: string): string {
	return text.replace(/[A-Z]/g, (letter) => `!${letter.toLowerCase()}`)
}

// the module line with the comment beside it
const MODULE_LINE_PATTERN = /^module\s+\S+[ \t]*(\/\/.*)?$/

// the most retracted ranges kept from one go.mod. a lookup compares a version with each kept range
const MAX_RETRACTED_RANGES = 1_000

/**
 * Parses the Go version, the deprecation and the retractions of a go.mod. These lines tell whether a release fits.
 */
export function parseGoModFile(goModText: string): GoModFile {
	// a directive stands on one line or opens a block of directives. a line that starts with a bracket closes the block
	const goModLines = goModText.split(/\r?\n/)
	const retractLines: string[] = []
	let retractBlockLines: string[] | undefined
	for (const goModLine of goModLines) {
		// a line inside a block is a retraction until the closing bracket
		if (retractBlockLines) {
			// the closing bracket ends the block
			if (/^\s*\)/.test(goModLine)) {
				retractLines.push(...retractBlockLines)
				retractBlockLines = undefined
			} else {
				retractBlockLines.push(goModLine)
			}
			continue
		}

		// a line outside a block opens a block or is a retraction of its own
		const [, blockStart] = goModLine.match(/^retract\s*\((.*)$/) ?? []
		const [, retractLine] = goModLine.match(/^retract\s+([^(]+)$/) ?? []
		retractBlockLines = blockStart === undefined ? undefined : [blockStart]
		retractLines.push(...(retractLine === undefined ? [] : [retractLine]))
	}

	// ponytail: a module that takes back more ranges than the limit keeps only its first ranges
	return {
		goVersion: goModLines.map((goModLine) => goModLine.match(/^go\s+([\w.]+)/)?.[1]).find(Boolean),
		deprecated: readDeprecation(goModLines),
		retractedRanges: retractLines.flatMap(toRetractedRanges).slice(0, MAX_RETRACTED_RANGES),
	}
}

// the deprecation is the paragraph that starts with "Deprecated:" in the comment above or beside the module line
function readDeprecation(goModLines: string[]): string | undefined {
	const moduleLineIndex = goModLines.findIndex((goModLine) => MODULE_LINE_PATTERN.test(goModLine))
	if (moduleLineIndex < 0) {
		return undefined
	}

	// the comment lines right above the module line, then the comment beside the module line
	let commentStartIndex = moduleLineIndex
	while (/^[ \t]*\/\//.test(goModLines[commentStartIndex - 1] ?? "")) {
		commentStartIndex--
	}
	const commentBeside = goModLines[moduleLineIndex]?.match(MODULE_LINE_PATTERN)?.[1]
	const commentLines = [
		...goModLines.slice(commentStartIndex, moduleLineIndex),
		...(commentBeside ? [commentBeside] : []),
	].map((commentLine) => commentLine.replace(/^[ \t]*\/\/[ \t]?/, ""))

	// the paragraph runs to the next blank line
	const deprecatedIndex = commentLines.findIndex((commentLine) => commentLine.startsWith("Deprecated:"))
	if (deprecatedIndex < 0) {
		return undefined
	}
	const blankLineIndex = commentLines.findIndex(
		(commentLine, commentLineIndex) => commentLineIndex > deprecatedIndex && !commentLine.trim(),
	)
	const deprecationParagraph = commentLines
		.slice(deprecatedIndex, blankLineIndex < 0 ? undefined : blankLineIndex)
		.join(" ")
	return deprecationParagraph.slice("Deprecated:".length).replace(/\s+/g, " ").trim() || "Deprecated"
}

// a retraction names one version or a range in brackets
function toRetractedRanges(retractLine: string): [string, string][] {
	const [firstVersion, lastVersion = firstVersion] =
		retractLine.replace(/\/\/.*/, "").match(/v\d+\.\d+\.\d+[\w.+-]*/g) ?? []
	return firstVersion && lastVersion ? [[firstVersion, lastVersion]] : []
}
