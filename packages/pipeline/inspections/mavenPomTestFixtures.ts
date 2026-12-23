// the texts of a pom.xml and the reads that the tests of its versions and of its limits share
import { createMavenCentralReader } from "./mavenCentralReader"
import { toManagementKey } from "./mavenPomModel"
import { createMavenPomReaders } from "./mavenPomReader"
import { decideModelVersions, type VersionDecision } from "./mavenPomVersions"
import { readTestSource } from "./sourceReadTestFixtures"

export const KETTLE = "com.acme:kettle"
export const SAMOVAR = "com.acme:samovar"

/**
 * Writes a pom.xml with one element on each line, so the first element is on line 2.
 */
export function toPomText(...pomElements: string[]): string {
	return ["<project>", ...pomElements, "</project>", ""].join("\n")
}

/**
 * Writes the elements of a coordinate.
 */
export function toCoordinate(packageName: string, packageVersion?: string): string {
	const [groupId, artifactId] = packageName.split(":")
	const versionElement = packageVersion ? `<version>${packageVersion}</version>` : ""
	return `<groupId>${groupId}</groupId><artifactId>${artifactId}</artifactId>${versionElement}`
}

/**
 * Writes the dependencyManagement element of a pom.xml.
 */
export function toManagement(...managedElements: string[]): string {
	return `<dependencyManagement><dependencies>${managedElements.join("")}</dependencies></dependencyManagement>`
}

/**
 * Writes the import of a BOM.
 */
export function toImport(packageName: string, packageVersion: string): string {
	return `<dependency>${toCoordinate(packageName, packageVersion)}<type>pom</type><scope>import</scope></dependency>`
}

/**
 * Returns a managed dependency of a stubbed POM.
 */
export function toManagedPom(
	packageName: string,
	packageVersion: string,
): { groupId: string; artifactId: string; version: string } {
	const [groupId = "", artifactId = ""] = packageName.split(":")
	return { groupId, artifactId, version: packageVersion }
}

type DecideVersionsOptions = {
	files: Record<string, string>
	// the modules to decide in this order with one reader. the result is the last module's
	pomPaths?: string[]
	packageNames: string[]
	isRepositoryPublic?: boolean
}

/**
 * Decides the versions of packages that a pom.xml declares with no version.
 */
export async function decideVersions({
	files,
	pomPaths = ["pom.xml"],
	packageNames,
	isRepositoryPublic = true,
}: DecideVersionsOptions): Promise<Record<string, VersionDecision | undefined>> {
	// read the build files and create the one reader that their modules share
	const { packageManifests } = readTestSource(new Map(Object.entries(files)), "upgrades")
	const mavenPoms = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "mavenPom")
	const mavenCentralReader = createMavenCentralReader({ isRepositoryPublic })
	const pomReader = createMavenPomReaders({ packageManifests, mavenCentralReader }).toPomReader(".")

	// find a version by the package's group and artifact
	const toKey = (packageName: string): string => {
		const [groupId = "", artifactId = ""] = packageName.split(":")
		return toManagementKey({ groupId, artifactId })
	}

	// decide the modules one after another
	let versionDecisions = new Map<string, VersionDecision>()
	for (const pomPath of pomPaths) {
		const mavenPom = mavenPoms.find(({ path }) => path === pomPath)
		if (!mavenPom) {
			throw new Error(`no row for ${pomPath}`)
		}
		const mavenModel = await pomReader.readModel({ mavenPom, pomLevel: 0 })
		versionDecisions = await decideModelVersions({
			pomReader,
			managementKeys: packageNames.map(toKey),
			mavenModel,
		})
	}

	// name each package as the test does
	return Object.fromEntries(packageNames.map((packageName) => [packageName, versionDecisions.get(toKey(packageName))]))
}
