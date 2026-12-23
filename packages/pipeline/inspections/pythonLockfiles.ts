// Decode pinned Python lockfiles without contacting the registry or running project code.
import { posix } from "node:path"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { pythonLockfileNames } from "./packageManifestPaths"
import { parseRepositoryToml } from "./parseRepositoryToml"
import { distributionName } from "./pythonProjects"

const lockedPackage = z.object({
	name: z.string(),
	version: z.string().optional(),
	markers: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
	"resolution-markers": z.array(z.string()).optional(),
	groups: z.array(z.string()).optional(),
	"python-versions": z.string().optional(),
	source: z
		.object({ registry: z.string().optional(), url: z.string().optional(), type: z.string().optional() })
		.optional(),
})
const pipenvGroup = z.record(
	z.string(),
	z.object({
		version: z.string().optional(),
		markers: z.string().optional(),
		index: z.string().optional(),
		git: z.string().optional(),
		path: z.string().optional(),
		file: z.string().optional(),
	}),
)
const pipenvLock = z.object({
	default: pipenvGroup.optional(),
	develop: pipenvGroup.optional(),
	_meta: z.object({ sources: z.array(z.object({ url: z.string() })).optional() }).optional(),
})
const pythonLock = z.object({ package: z.array(lockedPackage), "requires-python": z.string().optional() })
export type PythonPin = {
	version: string
	marker?: string
	pythonVersionRange?: string
	groups?: string[]
	isUnverifiedPin: boolean
	manager: string
}

function pipenvPins(text: string): [string, PythonPin][] {
	const pins: [string, PythonPin][] = []
	const data = pipenvLock.parse(JSON.parse(text))
	const hasUnverifiedSources = data._meta?.sources?.some(
		(source) => !/^https:\/\/pypi\.org\/simple\/?$/.test(source.url),
	)
	for (const [group, packages] of [
		["packages", data.default],
		["dev-packages", data.develop],
	] as const) {
		for (const [name, item] of Object.entries(packages ?? {})) {
			// Keep registry and local package sources distinct.
			const isUnverifiedPin = !!(
				hasUnverifiedSources ||
				item.git ||
				item.path ||
				item.file ||
				(item.index && item.index !== "pypi")
			)
			pins.push([
				distributionName(name),
				{
					groups: [group],
					version: item.version?.replace(/^==/, "") ?? "",
					// Preserve group-specific markers for the declaration join.
					marker: item.markers,
					isUnverifiedPin,
					manager: "pipenv",
				},
			])
		}
	}
	return pins
}
// Preserve the marker for each Poetry group, including groups without restrictions.
function pinsByGroup(item: z.infer<typeof lockedPackage>, pin: PythonPin): PythonPin[] {
	const markers = item.markers
	if (typeof markers === "object") {
		const groups = item.groups?.length ? item.groups : Object.keys(markers)
		return groups.map((group) => ({ ...pin, groups: [group], marker: markers[group] }))
	}
	// Keep string markers and uv resolution markers scoped to the entire pin.
	const marker = markers ?? item["resolution-markers"]?.join(" or ")
	return [{ ...pin, groups: item.groups, marker }]
}

// Separate Pipenv JSON from TOML lock data.
function readPins(filename: string, text: string, files: ReadonlyMap<string, string>): [string, PythonPin][] {
	const pins: [string, PythonPin][] = []
	if (filename === "Pipfile.lock") {
		return pipenvPins(text)
	}
	// Never resolve a path, editable or non-public index through PyPI.
	const data = pythonLock.parse(parseRepositoryToml(text, files))
	for (const item of data.package) {
		const index = item.source?.registry ?? item.source?.url
		const isUnverifiedPin =
			!!item.source &&
			(!index ||
				!/^https:\/\/pypi\.org\/simple\/?$/.test(index) ||
				(!!item.source.type && item.source.type !== "legacy"))
		// Group equivalent distribution spellings before joining locks.
		const name = distributionName(item.name)
		const pin = {
			version: item.version ?? "",
			pythonVersionRange: item["python-versions"],
			isUnverifiedPin: isUnverifiedPin || !item.version,
			manager: filename === "uv.lock" ? "uv" : "poetry",
		}
		for (const grouped of pinsByGroup(item, pin)) {
			pins.push([name, grouped])
		}
	}
	return pins
}

/** Group each workspace’s public and local pins by normalized distribution name. */
export function collectPythonPins(
	workspace: string,
	files: ReadonlyMap<string, string>,
	gaps: PackageCoverageGap[],
): Map<string, PythonPin[]> {
	const pins = new Map<string, PythonPin[]>()
	for (const filename of pythonLockfileNames) {
		const filePath = posix.join(workspace, filename)
		const text = files.get(filePath)
		if (text === undefined) {
			continue
		}
		// Preserve the other locks when one cannot be decoded.
		try {
			for (const [name, pin] of readPins(filename, text, files)) {
				pins.getOrInsertComputed(name, () => []).push(pin)
			}
		} catch {
			// Name the failed lock without exposing its contents.
			gaps.push({ filePath, packageCoverageReason: "Couldn’t parse the Python lockfile." })
		}
	}
	return pins
}
