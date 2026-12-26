// check when a POM of the repository is a parent or a BOM, how many published POMs one build reads, and that a
// repository whose build files inherit too many rows still ends with a report
import { afterEach, expect, test } from "bun:test"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { readGradleDependencies } from "./gradleDependencies"
import { createMavenCentralReader } from "./mavenCentralReader"
import { restoreMavenCentral, type StubPom, stubMavenCentral } from "./mavenCentralTestFixtures"
import { readMavenDependencies } from "./mavenDependencies"
import { MAX_PUBLISHED_POMS } from "./mavenPomReader"
import {
	decideVersions,
	KETTLE,
	SAMOVAR,
	toImport,
	toManagedPom,
	toManagement,
	toPomText,
} from "./mavenPomTestFixtures"
import { ROW_LIMIT_REASON } from "./packageCoverage"
import type { PackageRegistryStub } from "./packageRegistryTestFixtures"
import { readTestSource } from "./sourceReadTestFixtures"

afterEach(restoreMavenCentral)

const ORDERS_POM = "<groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version>"
const GUAVA_ELEMENT =
	"<dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><version>33.4.0-jre</version></dependency>"

const JACKSON = "<groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId>"
const BOOT_PARENT = "<groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId>"
const JACKSON_BOM = "<groupId>com.fasterxml.jackson</groupId><artifactId>jackson-bom</artifactId>"

test.each([
	{
		role: "parent",
		repositoryPackage: BOOT_PARENT,
		moduleElement: `<parent>${BOOT_PARENT}<version>3.5.0</version></parent>`,
		packageVersion: "2.19.0",
	},
	{
		role: "BOM",
		repositoryPackage: JACKSON_BOM,
		moduleElement: `<dependencyManagement><dependencies><dependency>${JACKSON_BOM}<version>2.19.1</version><type>pom</type><scope>import</scope></dependency></dependencies></dependencyManagement>`,
		packageVersion: "2.19.1",
	},
])("a module that names another version of a repository POM takes the published $role", async (moduleCase) => {
	// the repository's own POM of the name is a later version and manages an old Jackson
	const { repositoryPackage, moduleElement, packageVersion } = moduleCase
	stubMavenCentral()
	const files = new Map([
		[
			"pom.xml",
			`<project>${repositoryPackage}<version>9.0.0-SNAPSHOT</version><dependencyManagement><dependencies><dependency>${JACKSON}<version>2.9.0</version></dependency></dependencies></dependencyManagement></project>`,
		],
		[
			"api/pom.xml",
			`<project>${moduleElement}<artifactId>api</artifactId><dependencies><dependency>${JACKSON}</dependency></dependencies></project>`,
		],
	])
	const { dependencies } = await readMavenDependencies({
		files,
		packageManifests: readTestSource(files, "upgrades").packageManifests,
		mavenCentralReader: createMavenCentralReader({ isRepositoryPublic: true }),
	})
	expect(dependencies.get("maven:api:com.fasterxml.jackson.core:jackson-databind")).toMatchObject({
		installedPackageVersion: packageVersion,
	})
})

// publish a list of BOMs. the first one manages the kettle and the last one manages the samovar
function stubBoms(bomCount: number): { registryStub: PackageRegistryStub; bomImports: string[] } {
	const bomNames = Array.from({ length: bomCount }, (_, i) => `com.acme:bom-${i + 1}`)
	const stubPoms = Object.fromEntries(
		bomNames.map((bomName): [string, StubPom] => [`${bomName}:1.0`, { packaging: "pom" }]),
	)
	stubPoms["com.acme:bom-1:1.0"] = { managedDependencies: [toManagedPom(KETTLE, "1.4")] }
	stubPoms[`com.acme:bom-${bomCount}:1.0`] = { managedDependencies: [toManagedPom(SAMOVAR, "3.0")] }
	return {
		registryStub: stubMavenCentral({ stubPoms }),
		bomImports: bomNames.map((bomName) => toImport(bomName, "1.0")),
	}
}

test("a build as large as Spring Boot with Google Cloud's libraries-bom decides the version of its last BOM", async () => {
	// spring boot's parent with libraries-bom 26.97.0 needs 299 POMs
	const { registryStub, bomImports } = stubBoms(299)
	const versionDecisions = await decideVersions({
		files: { "pom.xml": toPomText(toManagement(...bomImports)) },
		packageNames: [KETTLE, SAMOVAR],
	})
	expect(versionDecisions[KETTLE]).toMatchObject({ packageVersion: "1.4" })
	expect(versionDecisions[SAMOVAR]).toMatchObject({ packageVersion: "3.0" })
	expect(registryStub.requestedUrls).toHaveLength(299)
})

test("two Inspections that read a build of the largest size at once ask for each POM once", async () => {
	// each build imports its own BOMs in three modules, and no BOM manages the kettle
	const groupIds = ["com.acme.api", "com.acme.jobs"]
	const toBomNames = (groupId: string): string[] =>
		Array.from({ length: MAX_PUBLISHED_POMS }, (_, i) => `${groupId}:bom-${i + 1}`)
	const registryStub = stubMavenCentral({
		stubPoms: Object.fromEntries(
			groupIds.flatMap(toBomNames).map((bomName): [string, StubPom] => [`${bomName}:1.0`, { packaging: "pom" }]),
		),
	})
	const pomPaths = ["api/pom.xml", "jobs/pom.xml", "web/pom.xml"]
	await Promise.all(
		groupIds.map((groupId) => {
			const pomText = toPomText(toManagement(...toBomNames(groupId).map((bomName) => toImport(bomName, "1.0"))))
			const files = Object.fromEntries(pomPaths.map((pomPath) => [pomPath, pomText]))
			return decideVersions({ files, pomPaths, packageNames: [KETTLE] })
		}),
	)
	expect(registryStub.requestedUrls).toHaveLength(2 * MAX_PUBLISHED_POMS)
})

test("a build that needs more than 350 BOMs keeps the versions that it decided", async () => {
	const { registryStub, bomImports } = stubBoms(351)
	const versionDecisions = await decideVersions({
		files: { "pom.xml": toPomText(toManagement(...bomImports)) },
		packageNames: [KETTLE, SAMOVAR],
	})

	// nothing leaves for the BOM past the limit
	expect(versionDecisions[KETTLE]).toMatchObject({ packageVersion: "1.4" })
	expect(versionDecisions[SAMOVAR]).toEqual({
		packageCoverageReason:
			"This build reads more than 350 parents and BOMs, so Carl stopped before one of them decided the version.",
	})
	expect(registryStub.requestedUrls).toHaveLength(350)
})

test("a later module keeps the versions of a BOM that its build read before the limit", async () => {
	// the first module reaches the limit. the second module imports the first BOM alone
	const { registryStub, bomImports } = stubBoms(MAX_PUBLISHED_POMS + 1)
	const versionDecisions = await decideVersions({
		files: {
			"first/pom.xml": toPomText(toManagement(...bomImports)),
			"second/pom.xml": toPomText(toManagement(...bomImports.slice(0, 1))),
		},
		pomPaths: ["first/pom.xml", "second/pom.xml"],
		packageNames: [KETTLE, SAMOVAR],
	})
	expect(versionDecisions[KETTLE]).toMatchObject({ packageVersion: "1.4" })
	expect(registryStub.requestedUrls).toHaveLength(MAX_PUBLISHED_POMS)
})

test("a chain of BOMs more than ten levels deep stops", async () => {
	const bomLevels = Array.from({ length: 12 }, (_, i) => i + 1)
	const registryStub = stubMavenCentral({
		stubPoms: Object.fromEntries(
			bomLevels.map((bomLevel): [string, StubPom] => [
				`com.acme:level-${bomLevel}:1.0`,
				{
					managedDependencies: [
						{ ...toManagedPom(`com.acme:level-${bomLevel + 1}`, "1.0"), type: "pom", scope: "import" },
					],
				},
			]),
		),
	})
	const versionDecisions = await decideVersions({
		files: { "pom.xml": toPomText(toManagement(toImport("com.acme:level-1", "1.0"))) },
		packageNames: [KETTLE],
	})
	expect(versionDecisions[KETTLE]).toEqual({
		packageCoverageReason:
			"This build’s parents and BOMs run more than 10 levels deep, so Carl stopped before one of them decided the version.",
	})
	expect(registryStub.requestedUrls).toHaveLength(10)
})

// give the root build file 1,000,000 copies of its one row
function repeatRootRow(packageManifest: SourceReaderPackageManifest): SourceReaderPackageManifest {
	if (packageManifest.manifestKind === "mavenPom" && packageManifest.path === "pom.xml") {
		return { ...packageManifest, properties: Array(1_000_000).fill(packageManifest.properties[0]) }
	}

	// a Gradle root file passes its plugins on to the projects below
	if (packageManifest.manifestKind === "gradleBuild" && packageManifest.path === "build.gradle") {
		return { ...packageManifest, plugins: Array(1_000_000).fill(packageManifest.plugins[0]) }
	}
	return packageManifest
}

test.each([
	{
		buildTool: "Maven",
		fileName: "pom.xml",
		rootText: `<project>${ORDERS_POM}<properties><java.version>21</java.version></properties></project>`,
		moduleText: `<project><parent>${ORDERS_POM}</parent><artifactId>api</artifactId><dependencies>${GUAVA_ELEMENT}</dependencies></project>`,
		readDependencies: readMavenDependencies,
		readModuleCount: 10,
	},
	{
		buildTool: "Gradle",
		fileName: "build.gradle",
		rootText: 'subprojects { apply plugin: "java" }',
		moduleText: 'dependencies { implementation "com.google.guava:guava:33.4.0-jre" }',
		readDependencies: readGradleDependencies,
		readModuleCount: 11,
	},
])(
	"$buildTool files past 10,000,000 inherited rows are gaps, and the files before them keep their packages",
	async ({ fileName, rootText, moduleText, readDependencies, readModuleCount }) => {
		// every module takes over the rows of the root build file
		stubMavenCentral()
		const modulePaths = Array.from({ length: 12 }, (_module, i) => `module-${i + 10}/${fileName}`)
		const files = new Map([
			["settings.gradle", ""],
			[fileName, rootText],
			...modulePaths.map((path): [string, string] => [path, moduleText]),
		])
		const { dependencies, packageCoverageGaps } = await readDependencies({
			files,
			packageManifests: readTestSource(files, "upgrades").packageManifests.map(repeatRootRow),
			mavenCentralReader: createMavenCentralReader({ isRepositoryPublic: true }),
		})
		expect([...dependencies.values()].map(({ declarationPath }) => declarationPath)).toEqual(
			modulePaths.slice(0, readModuleCount),
		)
		expect(packageCoverageGaps).toEqual(
			modulePaths.slice(readModuleCount).map((filePath) => ({ filePath, packageCoverageReason: ROW_LIMIT_REASON })),
		)
	},
)
