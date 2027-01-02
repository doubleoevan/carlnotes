// read a package's version list, its POM files and its Java requirement from Maven Central
import type { MavenPom } from "@carlnotes/contracts/sourceReaderManifests"
import { XMLParser } from "fast-xml-parser"
import { z } from "zod"
import { isRequestLimit, PackageRegistryError, readRegistryDocument } from "./packageRegistryFetch"
import { setNewestEntry } from "./setNewestEntry"
import { parseXmlDocument } from "./xmlDocument"

const MAVEN_CENTRAL_URL = "https://repo1.maven.org/maven2/"
// the largest document that a read accepts, about twice the size of the largest BOM in common use
const MAX_DOCUMENT_BYTES = 1_000_000
// how many POMs one worker process keeps. each module of a build reads its BOMs again, and two Inspections that run at
// once can need 350 POMs each
const MAX_CACHED_RELEASES = 768

// the characters of a group, and those of an artifact or a version, which are one path segment. a separator, white
// space and an unresolved property such as ${revision} match neither pattern
const GROUP_PATTERN = /^[\w-]+(?:\.[\w-]+)*$/
const SEGMENT_PATTERN = /^\w(?!.*\.\.)[\w.+-]*$/

export type MavenArtifact = { groupId: string; artifactId: string }
export type MavenCoordinate = MavenArtifact & { version: string }

// a published version's POM, and the time that Maven Central received it if the response says so
export type MavenRelease = { documentationUrl?: string; mavenPom: MavenPom; publishedAt?: string }

// a published POM never changes, so one worker process reads each of the newest ones once
const releaseCache = new Map<string, MavenRelease>()

/**
 * Forgets every cached POM.
 */
export function clearMavenRegistryReads(): void {
	releaseCache.clear()
}

/**
 * Returns the name of a Maven package, which is its group and its artifact.
 */
export function toMavenPackageName({ groupId, artifactId }: MavenArtifact): string {
	return `${groupId}:${artifactId}`
}

/**
 * Returns the coordinate of a package at one version. The name of the package is its group and its artifact.
 */
export function toMavenCoordinate({
	packageName,
	packageVersion,
}: {
	packageName: string
	packageVersion: string
}): MavenCoordinate {
	const [groupId = "", artifactId = ""] = packageName.split(":")
	return { groupId, artifactId, version: packageVersion }
}

/**
 * Checks whether a POM was read from Maven Central. The path of such a POM is its url.
 */
export function isPublishedPom(mavenPom: MavenPom): boolean {
	return mavenPom.path.startsWith(MAVEN_CENTRAL_URL)
}

/**
 * Reads every version of an artifact that Maven Central lists.
 */
export async function readMavenVersions(mavenArtifact: MavenArtifact, signal?: AbortSignal): Promise<string[]> {
	const { metadata: artifactMetadata } = await readMavenDocument({
		documentUrl: `${toArtifactUrl(mavenArtifact)}/maven-metadata.xml`,
		parseDocument: (documentText) => versionListSchema.parse(parseMavenXml(documentText)),
		signal,
	})
	return artifactMetadata.versioning.versions.version
}

/**
 * Reads the POM of a published version and the time that Maven Central received it.
 */
export async function readMavenRelease(mavenCoordinate: MavenCoordinate, signal?: AbortSignal): Promise<MavenRelease> {
	const pomUrl = toReleaseFileUrl(mavenCoordinate, "pom")
	const cachedRelease = releaseCache.get(pomUrl)
	if (cachedRelease) {
		return cachedRelease
	}

	// keep the newest releases for the next Inspection
	const mavenRelease = await readMavenDocument({
		documentUrl: pomUrl,
		parseDocument: (documentText, responseHeaders) => ({
			...toMavenRelease(documentText, pomUrl),
			publishedAt: toPublishedAt(responseHeaders),
		}),
		signal,
	})
	setNewestEntry({ entries: releaseCache, maxEntries: MAX_CACHED_RELEASES, key: pomUrl, value: mavenRelease })
	return mavenRelease
}

/**
 * Returns the artifact ids of the required dependencies in a published version's POM. Optional dependencies and test
 * dependencies are left out.
 */
export function readRequiredArtifactIds(mavenCoordinate: MavenCoordinate, signal?: AbortSignal): Promise<string[]> {
	return readMavenDocument({
		documentUrl: toReleaseFileUrl(mavenCoordinate, "pom"),
		parseDocument: (documentText) => {
			const { project: pomProject } = pomDependenciesSchema.parse(parseMavenXml(documentText))
			return (pomProject.dependencies?.dependency ?? []).flatMap(({ artifactId, scope, optional }) =>
				artifactId && scope !== "test" && optional !== "true" ? [artifactId] : [],
			)
		},
		signal,
	})
}

/**
 * Reads the Java release that a published version needs from its Gradle module file.
 */
export async function readRequiredJavaRelease(
	mavenCoordinate: MavenCoordinate,
	signal?: AbortSignal,
): Promise<number | undefined> {
	// most artifacts that Maven or an older Gradle published have no module file
	const moduleFile = await readMavenDocument({
		documentUrl: toReleaseFileUrl(mavenCoordinate, "module"),
		parseDocument: (documentText) => moduleFileSchema.parse(JSON.parse(documentText)),
		signal,
	}).catch((error: unknown) => {
		if (error instanceof PackageRegistryError && error.status === 404) {
			return undefined
		}
		throw error
	})

	// leave the requirement of such an artifact unknown
	if (!moduleFile) {
		return undefined
	}

	// a build uses the variant that fits its Java release, so the earliest one is what the version needs
	const javaReleases = moduleFile.variants.flatMap(
		({ attributes: variantAttributes }) => variantAttributes?.["org.gradle.jvm.version"] ?? [],
	)
	return javaReleases.length ? Math.min(...javaReleases) : undefined
}

function toReleaseFileUrl(mavenCoordinate: MavenCoordinate, fileExtension: "pom" | "module"): string {
	if (!SEGMENT_PATTERN.test(mavenCoordinate.version)) {
		throw new Error("Invalid Maven version")
	}
	// the name of the file repeats the artifact and the version
	const versionSegment = encodeURIComponent(mavenCoordinate.version)
	const fileName = `${encodeURIComponent(mavenCoordinate.artifactId)}-${versionSegment}.${fileExtension}`
	return `${toArtifactUrl(mavenCoordinate)}/${versionSegment}/${fileName}`
}

function toArtifactUrl({ groupId, artifactId }: MavenArtifact): string {
	if (!GROUP_PATTERN.test(groupId) || !SEGMENT_PATTERN.test(artifactId)) {
		throw new Error("Invalid Maven artifact")
	}
	return `${MAVEN_CENTRAL_URL}${groupId.replaceAll(".", "/")}/${encodeURIComponent(artifactId)}`
}

type ReadMavenDocumentOptions<MavenDocument> = {
	documentUrl: string
	parseDocument: (documentText: string, responseHeaders: Headers) => MavenDocument
	signal?: AbortSignal
}

function readMavenDocument<MavenDocument>(options: ReadMavenDocumentOptions<MavenDocument>): Promise<MavenDocument> {
	// a package that stays limited says nothing about the registry, so it fails with its own status
	return readRegistryDocument({ ...options, maxBytes: MAX_DOCUMENT_BYTES }).catch((error: unknown) => {
		throw isRequestLimit(error) ? new PackageRegistryError(429) : error
	})
}

function toPublishedAt(responseHeaders: Headers): string | undefined {
	// Maven Central sets the header to the time that it received the file
	const receivedAt = Date.parse(responseHeaders.get("last-modified") ?? "")
	return Number.isFinite(receivedAt) ? new Date(receivedAt).toISOString() : undefined
}

// a text element of a POM. an empty element is the same as none
const optionalText = z.string().min(1).optional().catch(undefined)
const optionalCoordinate = { groupId: optionalText, artifactId: optionalText, version: optionalText }
const requiredCoordinate = { groupId: z.string().min(1), artifactId: z.string().min(1), version: optionalText }

const pomSchema = z.object({
	project: z.object({
		url: optionalText,
		...optionalCoordinate,
		packaging: optionalText,
		parent: z.object(requiredCoordinate).optional().catch(undefined),
		properties: z.record(z.string(), z.unknown()).optional().catch(undefined),
		dependencyManagement: z
			.object({
				dependencies: z.object({
					// an entry that names no artifact manages nothing
					dependency: z.array(
						z
							.object({ ...requiredCoordinate, scope: optionalText, type: optionalText, classifier: optionalText })
							.nullable()
							.catch(null),
					),
				}),
			})
			.optional()
			.catch(undefined),
		// where the artifact moved and where its source lives
		distributionManagement: z
			.object({ relocation: z.object(optionalCoordinate).optional().catch(undefined) })
			.optional()
			.catch(undefined),
		scm: z.object({ url: optionalText, connection: optionalText, tag: optionalText }).optional().catch(undefined),
	}),
})

const pomDependenciesSchema = z.object({
	project: z.object({
		dependencies: z
			.object({
				dependency: z.array(z.object({ artifactId: optionalText, scope: optionalText, optional: optionalText })),
			})
			.optional()
			.catch(undefined),
	}),
})

const versionListSchema = z.object({
	metadata: z.object({ versioning: z.object({ versions: z.object({ version: z.array(z.string()) }) }) }),
})

// a module file can describe its component and list no variants
const moduleFileSchema = z.object({
	variants: z
		.array(
			z.object({
				attributes: z
					.object({ "org.gradle.jvm.version": z.coerce.number().int().positive().optional().catch(undefined) })
					.optional(),
			}),
		)
		.default([]),
})

// a published POM is never cited, so each of its rows has the document's first line
const PUBLISHED_POM_LINE = 1

// read a published POM into the row that the source reader gives for a pom.xml. its own dependencies and modules
// belong to no workspace
function toMavenRelease(documentText: string, pomUrl: string): MavenRelease {
	const { project: pomProject } = pomSchema.parse(parseMavenXml(documentText))
	const {
		url: documentationUrl,
		parent: pomParent,
		properties: pomProperties,
		dependencyManagement,
		distributionManagement,
		scm: sourceControl,
		...pomCoordinate
	} = pomProject
	const managedDependencies = dependencyManagement?.dependencies.dependency ?? []
	const mavenPom: MavenPom = {
		manifestKind: "mavenPom",
		path: pomUrl,
		...pomCoordinate,
		parent: pomParent && { ...pomParent, line: PUBLISHED_POM_LINE },
		modules: [],
		properties: Object.entries(pomProperties ?? {}).flatMap(([propertyName, propertyValue]) =>
			typeof propertyValue === "string" ? [{ name: propertyName, value: propertyValue, line: PUBLISHED_POM_LINE }] : [],
		),
		dependencies: [],
		managedDependencies: managedDependencies.flatMap((managedDependency) =>
			managedDependency ? [{ ...managedDependency, line: PUBLISHED_POM_LINE }] : [],
		),
		relocation: distributionManagement?.relocation,
		sourceRepository: sourceControl,
	}
	return { mavenPom, documentationUrl }
}

// the elements that repeat, by their path in the document
const LIST_PATHS = [
	"metadata.versioning.versions.version",
	"project.dependencies.dependency",
	"project.dependencyManagement.dependencies.dependency",
]

// keep every value as the text that the document holds
const xmlParser = new XMLParser({
	parseTagValue: false,
	removeNSPrefix: true,
	isArray: (_tagName, path) => LIST_PATHS.includes(String(path)),
})

/**
 * Parses a POM or a version list, throwing a SyntaxError for a text that is no such document.
 */
export function parseMavenXml(documentText: string): unknown {
	return parseXmlDocument(xmlParser, documentText)
}
