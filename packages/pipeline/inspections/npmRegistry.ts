import { retryRemoteRead } from "@carlnotes/server/inspectionRetry"
import { fetchPublicUrl, readBoundedBody } from "@carlnotes/server/publicFetch"
import { z } from "zod"

const npmMetadataSchema = z.object({
	"dist-tags": z.object({ latest: z.string() }),
	time: z.record(z.string(), z.string()),
	versions: z.record(
		z.string(),
		z
			.object({
				gitHead: z.string().optional().catch(undefined),
				engines: z.object({ node: z.string().optional(), bun: z.string().optional() }).optional(),
				// Older registry entries also use a boolean deprecation flag.
				deprecated: z
					.union([z.string(), z.boolean()])
					.transform((deprecation) =>
						typeof deprecation === "boolean" ? (deprecation ? "Deprecated" : undefined) : deprecation,
					)
					.nullish(),
				peerDependencies: z.record(z.string(), z.string()).optional(),
				peerDependenciesMeta: z.record(z.string(), z.object({ optional: z.boolean().optional() })).optional(),
			})
			.strip(),
	),
	repository: z.union([z.string(), z.object({ url: z.string(), directory: z.string().optional() })]).optional(),
})
export type NpmPackageMetadata = z.infer<typeof npmMetadataSchema>

// Keep a bounded set of public metadata only. Every lookup revalidates the registry's entity tag.
const npmMetadataCache = new Map<string, { entityTag: string; packageMetadata: NpmPackageMetadata }>()
/**
 * Checks previously fetched public metadata without sending a private dependency name to a registry.
 */
export function isKnownPublicPackageVersion(packageName: string, packageVersion: string): boolean {
	const publishedVersions = npmMetadataCache.get(toNpmPackageUrl(packageName))?.packageMetadata.versions
	return !!publishedVersions && Object.hasOwn(publishedVersions, packageVersion)
}

function toNpmPackageUrl(packageName: string): string {
	return "https://registry.npmjs.org/".concat(encodeURIComponent(packageName))
}

export class NpmRegistryError extends Error {
	constructor(readonly status: number) {
		super("Registry metadata unavailable")
	}
}

/** Reads the public package history from npm at most once per entity tag. */
export async function readNpmMetadata(packageName: string): Promise<NpmPackageMetadata> {
	// Revalidate the cached document with the registry.
	const packageUrl = toNpmPackageUrl(packageName)
	const cachedMetadata = npmMetadataCache.get(packageUrl)
	const response = await retryRemoteRead("registry", (requestSignal) =>
		fetchPublicUrl(packageUrl, {
			signal: AbortSignal.any([requestSignal, AbortSignal.timeout(12000)]),
			redirect: "error",
			headers: cachedMetadata ? { "If-None-Match": cachedMetadata.entityTag } : {},
		}),
	)
	if (response.status === 304 && cachedMetadata) {
		return cachedMetadata.packageMetadata
	}
	if (!response.ok) {
		await response.body?.cancel()
		throw new NpmRegistryError(response.status)
	}
	// Large packages publish thousands of versions in a single npm registry document.
	const responseText = await readBoundedBody({ response, label: packageUrl, maxBytes: 32_000_000 })
	const packageMetadata = npmMetadataSchema.parse(JSON.parse(responseText))
	const entityTag = response.headers.get("etag")
	// cache metadata with an entity tag
	if (entityTag) {
		if (npmMetadataCache.size >= 32) {
			npmMetadataCache.delete(npmMetadataCache.keys().next().value ?? "")
		}
		// store the latest tagged response
		npmMetadataCache.set(packageUrl, { packageMetadata, entityTag })
	}
	return packageMetadata
}
