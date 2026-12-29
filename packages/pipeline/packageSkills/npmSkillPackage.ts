import { npmPackageName } from "@carlnotes/contracts/packageSkills"
import { z } from "zod"
import {
	PackageRegistryError,
	type RegistryDocumentCache,
	readRegistryDocument,
} from "../inspections/packageRegistryFetch"

// Retain only the publisher identity, release pins and origin bindings.
const npmSkillMetadata = z.object({
	name: npmPackageName,
	homepage: z.string().optional(),
	repository: z.union([z.string(), z.object({ url: z.string(), directory: z.string().optional() })]).optional(),
	"dist-tags": z.record(z.string(), z.string()),
	versions: z.record(
		z.string(),
		z.object({
			name: z.string().optional(),
			version: z.string().optional(),
			gitHead: z.string().optional(),
			dist: z.object({ integrity: z.string().optional() }).optional(),
		}),
	),
})
export type SkillPackage = z.infer<typeof npmSkillMetadata>
const npmDocumentCache: RegistryDocumentCache<SkillPackage> = new Map()

/**
 * Resolve the exact npm package against the registry's own server.
 */
export function readSkillPackage(name: string): Promise<SkillPackage> {
	const key = npmPackageName.parse(name)
	return readRegistryDocument({
		documentUrl: `https://registry.npmjs.org/${encodeURIComponent(key)}`,
		maxBytes: 72 * 1024 * 1024,
		documentCache: npmDocumentCache,
		parseDocument(text) {
			const parsed = npmSkillMetadata.parse(JSON.parse(text))
			if (parsed.name !== key || !Object.keys(parsed.versions).length) {
				throw new PackageRegistryError(404)
			}
			return parsed
		},
	})
}

/** Include old release lines with recent downloads even after their tags move. */
export function downloadedPackageVersions(name: string, signal: AbortSignal) {
	const key = npmPackageName.parse(name)
	return readRegistryDocument({
		documentUrl: `https://api.npmjs.org/versions/${encodeURIComponent(key)}/last-week`,
		maxBytes: 2000000,
		signal,
		parseDocument(text) {
			const data = z
				.object({ package: z.literal(key), downloads: z.record(z.string(), z.number().nonnegative()) })
				.parse(JSON.parse(text))
			return Object.keys(data.downloads).filter((version) => data.downloads[version]! > 0)
		},
	})
}
