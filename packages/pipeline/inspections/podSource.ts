import { swiftRepository } from "@carlnotes/contracts/swiftPackage"
import { z } from "zod"
import { readRegistryDocument } from "./packageRegistryFetch"
import { podVersion } from "./packageVersions"

const publicSpec = z.object({
	name: z.string(),
	module_name: z
		.string()
		.regex(/^[A-Za-z_]\w*$/)
		.optional(),
	version: z.string(),
	source: z.object({ git: z.string(), tag: z.string() }),
})

// Validate the pod's own published metadata. The lock and a GitHub URL alone cannot establish ownership.
export function verifiedPodSource(name: string, version: string, text: string) {
	const spec = publicSpec.safeParse(JSON.parse(text)).data
	if (!spec || spec.name !== name || spec.version !== version || podVersion(spec.source.tag) !== version) {
		return
	}
	// Validate the full source repository.
	const repository = swiftRepository(spec.source.git)
	if (!repository) {
		return
	}
	return { repository, module: spec.module_name }
}

export type PodSourceReader = typeof readPodSource

// Share one podspec across workspaces and evidence checks within this Inspection only.
export function createPodSourceReader(load: PodSourceReader = readPodSource): PodSourceReader {
	const sources = new Map<string, ReturnType<PodSourceReader>>()
	return async (packageName, version, allowed, signal) => {
		signal?.throwIfAborted()
		if (!allowed()) {
			return
		}
		// Subspecs use the same public document. Recheck permission before using even a cached value.
		const key = packageName.split("/")[0] + "@" + version
		const pending = sources.getOrInsertComputed(key, () => load(packageName, version, allowed, signal))
		let source: Awaited<typeof pending>
		try {
			source = await pending
			return source
		} finally {
			// Let the next check retry a failed lookup without evicting a newer request.
			if (!source && sources.get(key) === pending) {
				sources.delete(key)
			}
		}
	}
}

async function readPodSource(packageName: string, version: string, allowed: () => boolean, signal?: AbortSignal) {
	const name = packageName.split("/")[0]
	if (!name || !/^[\w+-][\w.+-]*$/.test(name) || podVersion(version) !== version || !allowed()) {
		return
	}
	// Use the public trunk document at the exact release. Keep redirects and retries behind the registry boundary.
	return readRegistryDocument({
		documentUrl: "https://trunk.cocoapods.org/api/v1/pods/" + encodeURIComponent(name) + "/specs/" + version,
		parseDocument: (text) => verifiedPodSource(name, version, text),
		maxBytes: 1_000_000,
		signal,
		waitForRequestTurn: async () => {
			if (!allowed()) {
				throw Error("Missing public pod proof")
			}
		},
	})
}
