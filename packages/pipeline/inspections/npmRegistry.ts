import { z } from "zod"
import { type RegistryDocumentCache, readRegistryDocument } from "./packageRegistryFetch"

const npmMetadataSchema = z.object({
	"dist-tags": z.object({ latest: z.string() }),
	time: z.record(z.string(), z.string()),
	versions: z.record(
		z.string(),
		z
			.object({
				gitHead: z.string().optional().catch(undefined),
				// The first versions of lodash and jsdom list the names of their engines without a range.
				engines: z.object({ node: z.string().optional(), bun: z.string().optional() }).optional().catch(undefined),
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

// npm lists every version that a package ever published, so the document of drizzle-orm is 65 MB.
export const MAX_NPM_DOCUMENT_BYTES = 100_000_000

// Keep a bounded set of public metadata only. Every lookup revalidates the registry's entity tag.
const npmMetadataCache: RegistryDocumentCache<NpmPackageMetadata> = new Map()

/**
 * Checks previously fetched public metadata without sending a private dependency name to a registry.
 */
export function isKnownPublicPackageVersion(packageName: string, packageVersion: string): boolean {
	const publishedVersions = npmMetadataCache.get(toNpmPackageUrl(packageName))?.registryDocument.versions
	return !!publishedVersions && Object.hasOwn(publishedVersions, packageVersion)
}

/**
 * Returns the address of the document that lists every version of a package.
 */
export function toNpmPackageUrl(packageName: string): string {
	return "https://registry.npmjs.org/".concat(encodeURIComponent(packageName))
}

/**
 * Reads the public package history from npm at most once per entity tag.
 */
export function readNpmMetadata(packageName: string, signal?: AbortSignal): Promise<NpmPackageMetadata> {
	return readRegistryDocument({
		documentUrl: toNpmPackageUrl(packageName),
		parseDocument: (metadataText) => npmMetadataSchema.parse(JSON.parse(metadataText)),
		maxBytes: MAX_NPM_DOCUMENT_BYTES,
		documentCache: npmMetadataCache,
		signal,
	})
}
