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
import { toNewestMavenFlavor } from "../inspections/mavenVersions"
import { MAX_NPM_DOCUMENT_BYTES, toNpmPackageUrl } from "../inspections/npmRegistry"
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
import type { RepositoryReader } from "../inspections/repositoryReader"
import { createRustEvidenceReader } from "../inspections/rustRegistry"
import { createSwiftRegistry } from "../inspections/swiftRegistry"

type ReadRegistryEvidenceOptions = {
	signal?: AbortSignal
	// reads the package's GitHub repository. a Swift package needs no such reader, because GitHub is also its registry
	repositoryReader?: RepositoryReader
}

/**
 * Reads the published releases of a public package from its registry, with their notes from its GitHub repository.
 */
export async function readRegistryEvidence(
	{ name: packageName, registry }: PackageSkill,
	{ signal, repositoryReader }: ReadRegistryEvidenceOptions = {},
): Promise<PackageReleaseEvidence> {
	const readerOptions = { isPublicRepository: false, signal, repositoryReader }
	switch (registry) {
		case "swift":
			return createSwiftRegistry({ isPrivate: false, metadata: new Map(), save: async () => {} }, signal).readEvidence(
				packageName,
				[],
			)
		case "pypi":
			return createPythonEvidenceReader(new Date(), signal, repositoryReader)(packageName, [])
		case "cargo":
			return createRustEvidenceReader(readerOptions)(packageName, [])
		// Read only published registry records.
		case "nuget":
			return createNugetEvidenceReader(readerOptions)(packageName, [])
		case "composer":
			return createPackagistEvidenceReader(readerOptions)(packageName)
		case "rubygems":
			return createGemEvidenceReader(readerOptions)(packageName, [])
		// Keep module paths and Maven coordinates intact.
		case "go":
			return readGoReleaseEvidence(packageName, { signal, repositoryReader })
		case "maven": {
			// Reuse the same POM, relocation and source checks as the Tech Stack reader.
			const mavenCentralReader = createMavenCentralReader({
				isRepositoryPublic: true,
				signal,
				shouldThrowIfVersionListMissing: true,
			})
			const mavenCoordinate = toMavenCoordinate({ packageName, packageVersion: "" })
			const readVersionsResult = await mavenCentralReader.readVersions(mavenCoordinate)
			// Guava has each release once for Java and once for Android. Follow the flavor of the newest release.
			const mavenFlavor =
				"mavenDocument" in readVersionsResult ? toNewestMavenFlavor(readVersionsResult.mavenDocument) : ""
			const readMavenEvidenceResult = await createMavenEvidenceReader({
				mavenCentralReader: { ...mavenCentralReader, readVersions: async () => readVersionsResult },
				repositoryReader,
				shouldIncludeReleaseFacts: false,
			})({ ...mavenCoordinate, version: mavenFlavor && `0-${mavenFlavor}` })
			if (!("releaseEvidence" in readMavenEvidenceResult)) {
				throw Error("No Maven release evidence")
			}
			return readMavenEvidenceResult.releaseEvidence
		}
		// Reject all other registries.
		default:
			throw Error("Unsupported registry")
	}
}

// Read the previous major only for a boundary check. It never owns the Topic.
async function readGoReleaseEvidence(
	modulePath: string,
	{ signal, repositoryReader }: ReadRegistryEvidenceOptions,
): Promise<PackageReleaseEvidence> {
	const readGoModuleEvidence = createGoModuleEvidenceReader(repositoryReader, new Date(), { scope: "releases", signal })
	const releaseEvidence = await readGoModuleEvidence(modulePath, [])
	const majorNumber = Number(modulePath.match(/\/v(\d+)$/)?.[1] ?? 0)
	if (majorNumber < 2) {
		return releaseEvidence
	}
	const previousPath = modulePath.replace(/\/v\d+$/, majorNumber > 2 ? `/v${majorNumber - 1}` : "")
	// A missing predecessor leaves a gap without changing the selected path.
	const readGoModuleVersions = createGoModuleEvidenceReader(repositoryReader, new Date(), { scope: "versions", signal })
	const previousReleaseEvidence = await readGoModuleVersions(previousPath, []).catch(() => {
		signal?.throwIfAborted()
		return null
	})
	return {
		...releaseEvidence,
		packageMetadataByVersion: {
			...previousReleaseEvidence?.packageMetadataByVersion,
			...releaseEvidence.packageMetadataByVersion,
		},
	}
}

export async function readSkillPackage(key: string, signal?: AbortSignal): Promise<SkillPackageMetadata> {
	const identity = skillPackageFromKey(key)
	if (identity.registry === "npm") {
		return { ...(await readNpmSkillPackage(identity.name, signal)) }
	}
	const registryEvidence = await readRegistryEvidence(identity, { signal })
	return skillReleaseMetadata(identity, registryEvidence)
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
	const releaseNotes = evidence.changes
		.filter((note) => stableVersions.includes(note.version) && note.text && note.url.startsWith("https://"))
		.map((note) => ({ ...note, url: releaseNoteUrl(registry, note.url) }))
	return {
		registry,
		name,
		repository: evidence.packageRepositoryUrl,
		homepage: evidence.packageDocumentationUrl,
		versions,
		"dist-tags": { latest },
		releaseNotes,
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
			peerDependencies: z.record(z.string(), z.string()).optional(),
		}),
	),
})
export type SkillPackageMetadata = z.infer<typeof npmSkillMetadata> & {
	registry?: SkillRegistry
	guides?: Map<string, { version: string; text: string }>
	releaseNotes?: SkillReleaseNote[]
}

/** A release of a package with the text of its page. */
export type SkillReleaseNote = PackageReleaseEvidence["changes"][number]

const npmDocumentCache: RegistryDocumentCache<SkillPackageMetadata> = new Map()

/**
 * Resolve the exact npm package against the registry's own server.
 */
function readNpmSkillPackage(name: string, signal?: AbortSignal): Promise<SkillPackageMetadata> {
	const key = npmPackageName.parse(name)
	return readRegistryDocument({
		documentUrl: toNpmPackageUrl(key),
		maxBytes: MAX_NPM_DOCUMENT_BYTES,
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
	return registry === "nuget" ? url.replace(/#releasenotes-body-tab$/, "") : toReleasePageUrl(url)
}

/**
 * Returns the address of a GitHub release with the plain characters of its tag, as in releases/tag/@scope/name@1.0.0.
 * Any other address stays as it is.
 */
export function toReleasePageUrl(url: string): string {
	const isReleasePage = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\//.test(url)
	return isReleasePage ? url.replace(/%2F/gi, "/").replaceAll("%40", "@") : url
}
