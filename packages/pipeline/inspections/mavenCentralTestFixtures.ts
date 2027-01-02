// a stub of Maven Central that returns the releases recorded from it and those that a test adds
import recording from "../fixtures/maven-central-recording.json"
import { clearPublicMavenVersions } from "./mavenCentralReader"
import { clearMavenRegistryReads } from "./mavenRegistry"
import { type PackageRegistryStub, type StubRepository, stubPackageRegistry } from "./packageRegistryTestFixtures"

type StubCoordinate = { groupId?: string; artifactId?: string; version?: string }

// what a published POM says about its artifact, in the names of its elements. managed lists its managed dependencies
// and its BOM imports, and lastModified is the time that Maven Central received it
export type StubPom = StubCoordinate & {
	packaging?: string
	parent?: StubCoordinate
	properties?: Record<string, string>
	managedDependencies?: (StubCoordinate & { type?: string; scope?: string; classifier?: string })[]
	relocation?: StubCoordinate
	scm?: { url?: string; connection?: string; tag?: string }
	lastModified?: string
}

type StubMavenCentral = {
	// releases beside the recorded ones, by group, artifact and version
	stubPoms?: Record<string, StubPom>
	// the listed versions of an artifact, by group and artifact
	versionLists?: Record<string, string[]>
	// the Java release that each variant of a module file names, by group, artifact and version
	javaRequirements?: Record<string, (string | number)[]>
	repositories?: Record<string, StubRepository>
	// the response of a request that fails, by the request's url and how many times that url was requested
	toFailureResponse?: (url: string, requestCount: number) => Response | undefined
}

// the stub that runs now. the next stub or the end of the test restores the real fetch
let activeStub: PackageRegistryStub | undefined

/**
 * Starts the stub with no POM in the cache, in place of an earlier stub of the same test.
 */
export function stubMavenCentral({
	stubPoms,
	versionLists,
	javaRequirements,
	repositories,
	toFailureResponse,
}: StubMavenCentral = {}): PackageRegistryStub {
	activeStub?.restoreFetch()
	clearMavenRegistryReads()
	const centralReleases: MavenCentralReleases = {
		stubPoms: { ...recording.stubPoms, ...stubPoms },
		versionLists: { ...recording.versionLists, ...versionLists },
		javaRequirements: { ...recording.javaRequirements, ...javaRequirements },
	}
	activeStub = stubPackageRegistry({
		registryHost: "repo1.maven.org",
		toRegistryResponse: (requestPath) => toMavenCentralResponse(centralReleases, decodeURIComponent(requestPath)),
		repositories,
		toFailureResponse,
	})
	return activeStub
}

/**
 * Restores the real fetch and forgets every version that a test proved public.
 */
export function restoreMavenCentral(): void {
	activeStub?.restoreFetch()
	activeStub = undefined
	clearPublicMavenVersions()
}

type MavenCentralReleases = Required<Pick<StubMavenCentral, "stubPoms" | "versionLists" | "javaRequirements">>

/**
 * Returns Maven Central's response for a request path.
 */
export function toMavenCentralResponse(centralReleases: MavenCentralReleases, requestPath: string): Response {
	// read the coordinate from the path, which holds the group's folders, the artifact, the version and the file
	const pathSegments = requestPath.split("/").slice(1)
	const fileName = pathSegments.pop() ?? ""
	const isVersionList = fileName === "maven-metadata.xml"
	const packageVersion = isVersionList ? "" : (pathSegments.pop() ?? "")
	const artifactId = pathSegments.pop() ?? ""
	const packageName = `${pathSegments.join(".")}:${artifactId}`

	// return the version list
	const listedVersions = centralReleases.versionLists[packageName]
	if (isVersionList && listedVersions) {
		return new Response(toXml("metadata", { versioning: { versions: { version: listedVersions } } }))
	}

	// return the module file
	const javaReleases = centralReleases.javaRequirements[`${packageName}:${packageVersion}`]
	if (fileName.endsWith(".module") && javaReleases) {
		return Response.json({ variants: javaReleases.map(toModuleVariant) })
	}

	// return the POM, or nothing for a file that no release has
	const stubPom = centralReleases.stubPoms[`${packageName}:${packageVersion}`]
	if (fileName.endsWith(".pom") && stubPom) {
		return new Response(
			toPomText(stubPom),
			stubPom.lastModified ? { headers: { "Last-Modified": stubPom.lastModified } } : {},
		)
	}
	return new Response("not found", { status: 404 })
}

function toModuleVariant(javaRelease: string | number): Record<string, unknown> {
	return { name: "apiElements", attributes: { "org.gradle.jvm.version": javaRelease } }
}

function toPomText({ managedDependencies, relocation, lastModified: _lastModified, ...pomElements }: StubPom): string {
	return toXml("project", {
		...pomElements,
		...(managedDependencies && { dependencyManagement: { dependencies: { dependency: managedDependencies } } }),
		...(relocation && { distributionManagement: { relocation } }),
	})
}

// write a value as an XML element, a list as one element for each item and an object as its nested elements
function toXml(elementName: string, elementValue: unknown): string {
	if (Array.isArray(elementValue)) {
		return elementValue.map((listedValue) => toXml(elementName, listedValue)).join("")
	}
	// write a text between its tags
	if (typeof elementValue !== "object" || !elementValue) {
		return `<${elementName}>${Bun.escapeHTML(String(elementValue))}</${elementName}>`
	}
	// write the nested elements in their order
	const childElements = Object.entries(elementValue).map(([childName, childValue]) => toXml(childName, childValue))
	return `<${elementName}>${childElements.join("")}</${elementName}>`
}
