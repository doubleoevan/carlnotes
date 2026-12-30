import {
	npmPackageName,
	type PackageSkill,
	type SkillRegistry,
	skillPackageFromKey,
} from "@carlnotes/contracts/packageSkills"
import { z } from "zod"
import { createGemEvidenceReader } from "../inspections/gemReleaseEvidence"
import { createGoModuleEvidenceReader } from "../inspections/goModuleEvidence"
import { createMavenCentralReader } from "../inspections/mavenCentralReader"
import { createMavenEvidenceReader } from "../inspections/mavenPackageEvidence"
import { toMavenCoordinate } from "../inspections/mavenRegistry"
import { createNugetEvidenceReader } from "../inspections/nugetPackageEvidence"
import {
	PackageRegistryError,
	type RegistryDocumentCache,
	readRegistryDocument,
} from "../inspections/packageRegistryFetch"
import type { PackageReleaseEvidence } from "../inspections/packageReleaseEvidence"
import { toVersionRules } from "../inspections/packageVersions"
import { createPackagistEvidenceReader } from "../inspections/packagistRegistry"
import { createPythonEvidenceReader } from "../inspections/pythonRegistry"
import { createRustEvidenceReader } from "../inspections/rustRegistry"
import { createSwiftRegistry } from "../inspections/swiftRegistry"

// Read published metadata for an explicitly public assignment.
async function registryEvidence(
	{ name, registry }: PackageSkill,
	signal?: AbortSignal,
): Promise<PackageReleaseEvidence> {
	const options = { isPublicRepository: false, signal }
	switch (registry) {
		case "swift":
			return createSwiftRegistry({ isPrivate: false, metadata: new Map(), save: async () => {} }, signal).readEvidence(
				name,
				[],
			)
		case "pypi":
			return createPythonEvidenceReader(new Date(), signal)(name, [])
		case "cargo":
			return createRustEvidenceReader(options)(name, [])
		// Read only published registry records.
		case "nuget":
			return createNugetEvidenceReader(options)(name, [])
		case "composer":
			return createPackagistEvidenceReader(options)(name)
		case "rubygems":
			return createGemEvidenceReader(options)(name, [])
		// Keep module paths and Maven coordinates intact.
		case "go":
			return goSkillEvidence(name, signal)
		case "maven": {
			// Reuse the same POM, relocation and source checks as the Tech Stack reader.
			const mavenCentralReader = createMavenCentralReader({
				isRepositoryPublic: true,
				signal,
				shouldThrowIfVersionListMissing: true,
			})
			const result = await createMavenEvidenceReader({ mavenCentralReader, shouldIncludeReleaseFacts: false })(
				toMavenCoordinate({ packageName: name, packageVersion: "" }),
			)
			if (!("releaseEvidence" in result)) {
				throw Error("No Maven release evidence")
			}
			return result.releaseEvidence
		}
		// Reject all other registries.
		default:
			throw Error("Unsupported registry")
	}
}

// Read the previous major only for a boundary check. It never owns the Topic.
async function goSkillEvidence(name: string, signal?: AbortSignal) {
	const read = createGoModuleEvidenceReader(undefined, new Date(), { scope: "releases", signal })
	const current = await read(name, [])
	const major = Number(name.match(/\/v(\d+)$/)?.[1] ?? 0)
	if (major < 2) {
		return current
	}
	const previousPath = name.replace(/\/v\d+$/, major > 2 ? `/v${major - 1}` : "")
	// A missing predecessor leaves a gap without changing the selected path.
	const readVersions = createGoModuleEvidenceReader(undefined, new Date(), { scope: "versions", signal })
	const previous = await readVersions(previousPath, []).catch(() => {
		signal?.throwIfAborted()
		return null
	})
	return {
		...current,
		packageMetadataByVersion: { ...previous?.packageMetadataByVersion, ...current.packageMetadataByVersion },
	}
}

export async function readSkillPackage(key: string, signal?: AbortSignal): Promise<SkillPackageMetadata> {
	const identity = skillPackageFromKey(key)
	if (identity.registry === "npm") {
		return { ...(await readNpmSkillPackage(identity.name, signal)) }
	}
	const evidence = await registryEvidence(identity, signal)
	return skillReleaseMetadata(identity, evidence)
}

// Keep the official links and the exact stable release spellings, including non-semver versions.
export function skillReleaseMetadata(
	{ registry, name }: PackageSkill,
	evidence: PackageReleaseEvidence,
): SkillPackageMetadata {
	const { isStableVersion, compareVersions } = toVersionRules(registry)
	const stableVersions = Object.entries(evidence.packageMetadataByVersion)
		.filter(([version, meta]) => isStableVersion(version) && !meta.isRetracted)
		.map(([version]) => version)
		.sort(compareVersions)
	// Verify the Inspection reader's latest release.
	const latest = evidence.latestStablePackageVersion
	if (!latest || !stableVersions.includes(latest)) {
		throw new PackageRegistryError(404)
	}
	// Read a Swift guide at the verified release commit, even when the default branch has moved.
	const versions = Object.fromEntries(
		stableVersions.map((pin) => {
			const gitHead = registry === "swift" ? evidence.swiftCommits?.[pin] : undefined
			return [pin, gitHead ? { version: pin, name, gitHead } : { version: pin, name }]
		}),
	)
	// Include only notes that the Inspection reader tied to these releases.
	const notes = evidence.changes
		.filter((note) => stableVersions.includes(note.version) && note.text && note.url.startsWith("https://"))
		.map((note) => ({ ...note, url: releaseNoteUrl(registry, note.url) }))
	return {
		registry,
		name,
		repository: evidence.packageRepositoryUrl,
		homepage: evidence.packageDocumentationUrl,
		versions,
		"dist-tags": { latest },
		notes,
	}
}

// Retain only the publisher identity, stable releases and origin bindings.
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
export type SkillPackageMetadata = z.infer<typeof npmSkillMetadata> & {
	registry?: SkillRegistry
	guides?: Map<string, { version: string; text: string }>
	notes?: PackageReleaseEvidence["changes"]
}
const npmDocumentCache: RegistryDocumentCache<SkillPackageMetadata> = new Map()

/**
 * Resolve the exact npm package against the registry's own server.
 */
function readNpmSkillPackage(name: string, signal?: AbortSignal): Promise<SkillPackageMetadata> {
	const key = npmPackageName.parse(name)
	return readRegistryDocument({
		documentUrl: `https://registry.npmjs.org/${encodeURIComponent(key)}`,
		maxBytes: 72 * 1024 * 1024,
		documentCache: npmDocumentCache,
		signal,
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

// Normalize only links that an Inspection already attributed to this release.
function releaseNoteUrl(registry: SkillRegistry, url: string) {
	if (registry === "nuget") {
		return url.replace(/#releasenotes-body-tab$/, "")
	}
	// Decode only the separators of a verified Go submodule tag.
	if (registry === "go" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\//.test(url)) {
		return url.replace(/%2F/gi, "/")
	}
	return url
}
