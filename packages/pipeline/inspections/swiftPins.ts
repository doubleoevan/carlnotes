import { posix } from "node:path"
import { swiftRepository, swiftVersion } from "@carlnotes/contracts/swiftPackage"
import { z } from "zod"

const pin = z.object({
	location: z.string().optional(),
	repositoryURL: z.string().optional(),
	kind: z.string().optional(),
	state: z.object({ version: z.string().nullish(), branch: z.string().nullish(), revision: z.string().optional() }),
})
const resolution = z.union([
	z.object({ version: z.union([z.literal(2), z.literal(3)]), pins: z.array(pin) }),
	z.object({ version: z.literal(1), object: z.object({ pins: z.array(pin) }) }),
])
type SwiftPin = { version: string; revision?: string }
export type SwiftPins = Map<string, SwiftPin | undefined>

// Read the original lock envelope and its modern replacements without trusting the package identity label.
export function readSwiftPins(text: string): SwiftPins | undefined {
	try {
		const lock = resolution.parse(JSON.parse(text))
		const pins: SwiftPins = new Map()
		for (const entry of "pins" in lock ? lock.pins : lock.object.pins) {
			const coordinate = swiftRepository(entry.location ?? entry.repositoryURL ?? "")
			// Skip pins without a canonical repository.
			if (!coordinate) {
				continue
			}
			// An invalid or conflicting pin never falls back to the spelling in the manifest.
			mergePin(pins, coordinate, releasePin(entry))
		}
		return pins
	} catch {
		return
	}
}

// Associate Xcode workspace locks with their own project or containing workspace.
export function swiftLockFolder(path: string): string {
	return (
		posix.dirname(path).replace(/(?:^|\/)(?:[^/]+\.xcodeproj\/)?[^/]+\.xcworkspace\/xcshareddata\/swiftpm$/, "") || "."
	)
}

// Keep only stable releases from source control.
function releasePin(entry: z.infer<typeof pin>): SwiftPin | undefined {
	const eligible = (!entry.kind || entry.kind === "remoteSourceControl") && !entry.state.branch
	const version = eligible ? swiftVersion(entry.state.version ?? "") : undefined
	return version ? { version, revision: entry.state.revision } : undefined
}

// Preserve ambiguity once two pins for a repository disagree, even across separate lockfiles.
function mergePin(pins: SwiftPins, coordinate: string, incoming: SwiftPin | undefined): void {
	const existing = pins.get(coordinate)
	const conflict =
		pins.has(coordinate) && (existing?.version !== incoming?.version || existing?.revision !== incoming?.revision)
	pins.set(coordinate, conflict ? undefined : incoming)
}

// Preserve disjoint packages and refuse a conflicting version even when two Xcode locks share a directory.
export function mergeSwiftPins(current: SwiftPins, next: SwiftPins): void {
	for (const [coordinate, incoming] of next) {
		mergePin(current, coordinate, incoming)
	}
}
