// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a pom.xml writes its properties this way
import { afterEach, expect, test } from "bun:test"
import { toInspectionReportCard } from "./inspectionReportCard"
import { restoreMavenCentral, stubMavenCentral } from "./mavenCentralTestFixtures"
import { files as npmFiles } from "./packageChangeTestFixtures"
import { readPackageReport } from "./packageReportTestFixtures"

const AS_OF = new Date("2026-12-20T00:00:00Z")
const CENTRAL = "https://repo1.maven.org/maven2/"
const JACKSON = "com.fasterxml.jackson.core:jackson-databind"
const UNREAD_REGISTRY = "Couldn’t read the package metadata from Maven Central."

// a Maven module that calls Jackson once and uses an artifact that its author moved
const apiPom = `<project>
	<groupId>com.acme</groupId>
	<artifactId>api</artifactId>
	<version>1.0.0</version>
	<properties>
		<maven.compiler.release>17</maven.compiler.release>
		<jackson.version>2.19.0</jackson.version>
	</properties>
	<dependencies>
		<dependency>
			<groupId>com.fasterxml.jackson.core</groupId>
			<artifactId>jackson-databind</artifactId>
			<version>\${jackson.version}</version>
		</dependency>
		<dependency>
			<groupId>mysql</groupId>
			<artifactId>mysql-connector-java</artifactId>
			<version>8.0.30</version>
		</dependency>
	</dependencies>
</project>
`
const orderReader = `package com.acme;

import com.fasterxml.jackson.databind.ObjectMapper;

class OrderReader {
    private final ObjectMapper mapper = new ObjectMapper();

    Object read(String text) throws Exception {
        return mapper.readTree(text);
    }
}
`
const mavenFiles = new Map([
	["api/pom.xml", apiPom],
	["api/src/main/java/com/acme/OrderReader.java", orderReader],
])
const repositories = {
	"FasterXML/jackson-databind": {
		releases: [
			{
				tagName: "jackson-databind-2.23.1",
				publishedAt: "2026-12-13T04:00:00Z",
				body: "- Add streaming to readTree\n- Add caching to writeValue",
			},
		],
	},
}

afterEach(restoreMavenCentral)

// start the stub and return the urls that the code requests below Maven Central
function startMavenCentral(stubOptions: Parameters<typeof stubMavenCentral>[0] = { repositories }): () => string[] {
	const registryStub = stubMavenCentral(stubOptions)
	return () => registryStub.requestedUrls.filter((url) => url.startsWith(CENTRAL))
}

test("a long release note never cuts the steps out of a fix", async () => {
	// a release note at its longest beside a module whose folder name is long
	const releaseNote = `- Add streaming to readTree ${"for large documents ".repeat(30)}`
	const repositoryReleases = [
		{ tagName: "jackson-databind-2.23.1", publishedAt: "2026-12-13T04:00:00Z", body: releaseNote },
	]
	startMavenCentral({ repositories: { "FasterXML/jackson-databind": { releases: repositoryReleases } } })
	const moduleFolder = `services/${"orders-and-returns/".repeat(10)}api`
	const packageReport = await readPackageReport({
		snapshotFiles: new Map(
			mavenFiles.entries().map(([path, fileText]) => [path.replace("api", moduleFolder), fileText]),
		),
		asOf: AS_OF,
	})

	// the declaration line, the check and the unknown Java requirement all stay inside the stored length
	const adoptionFix = packageReport.findings.find(({ findingType }) => findingType === "adoptPackageFeature")?.fix ?? ""
	expect(adoptionFix.length).toBeLessThanOrEqual(1_000)
	expect(adoptionFix).toStartWith(`Move ${JACKSON} to 2.23.1`)
	expect(adoptionFix).toContain(`Set 2.23.1 in the declaration at \`${moduleFolder}/pom.xml:7\``)
	expect(adoptionFix).toContain("run `mvn -q verify`.")
	expect(adoptionFix).toContain("Confirm that it runs on Java 17.")
})

test("a release that adds to a called method is an adoption at the call and keeps the declaration that decides the version", async () => {
	startMavenCentral()
	const { packageChanges, findings: packageFindings } = await readPackageReport({
		snapshotFiles: mavenFiles,
		asOf: AS_OF,
	})
	const [adoptionChange, ...otherChanges] = packageChanges.filter(({ packageName }) => packageName === JACKSON)
	expect(otherChanges).toEqual([])
	expect(adoptionChange).toMatchObject({
		ecosystem: "maven",
		installedPackageVersion: "2.19.0",
		targetPackageVersion: "2.23.1",
		packageChangeKinds: ["New features"],
		packageChangeSummary: "- Add streaming to readTree",
		packageEvidenceUrl: "https://github.com/FasterXML/jackson-databind/releases/tag/jackson-databind-2.23.1",
		packageRepositoryUrl: "https://github.com/FasterXML/jackson-databind",
		declaringWorkspacePaths: ["api"],
		declarationPath: "api/pom.xml",
		declarationLine: 7,
		isPackageMigrationPlanRequired: false,
	})

	// Maven's own order settles the version, so the version is installed
	expect(adoptionChange).not.toHaveProperty("isDeclaredPackageVersion")
	expect(adoptionChange?.packageCallSites).toMatchObject([{ api: "readTree", line: 9 }])
	expect(packageFindings).toContainEqual(
		expect.objectContaining({
			filePath: "api/src/main/java/com/acme/OrderReader.java",
			focusLine: 9,
			findingType: "adoptPackageFeature",
		}),
	)
})

test("an artifact that its author moved is a replacement at its declaration once Maven Central lists the new one", async () => {
	startMavenCentral()
	const { packageChanges, findings: packageFindings } = await readPackageReport({
		snapshotFiles: mavenFiles,
		asOf: AS_OF,
	})
	const movedChanges = packageChanges.filter(({ packageName }) => packageName === "mysql:mysql-connector-java")
	expect(movedChanges).toMatchObject([
		{
			installedPackageVersion: "8.0.30",
			packageChangeKinds: ["Replacements"],
			packageChangeSummary: "Replace mysql:mysql-connector-java with com.mysql:mysql-connector-j",
			replacementPackageName: "com.mysql:mysql-connector-j",
			replacementPackageVersion: "26.10.0",
			packageEvidenceUrl: "https://central.sonatype.com/artifact/mysql/mysql-connector-java/8.0.33",
		},
	])
	expect(movedChanges[0]?.packageChangeReason).toBe(
		"Author deprecation: Maven Central lists com.mysql:mysql-connector-j as the new name of this package. com.mysql:mysql-connector-j 26.10.0 was published 2026-10-20.",
	)
	expect(packageFindings).toContainEqual(
		expect.objectContaining({ filePath: "api/pom.xml", focusLine: 15, findingType: "replacePackage" }),
	)

	// the new artifact is not named while nothing on Maven Central confirms it
	startMavenCentral({ repositories, versionLists: { "com.mysql:mysql-connector-j": [] } })
	const unconfirmedReport = await readPackageReport({ snapshotFiles: mavenFiles, asOf: AS_OF })
	const reviewChange = unconfirmedReport.packageChanges.find(
		({ packageName }) => packageName === "mysql:mysql-connector-java",
	)
	expect(reviewChange).toMatchObject({
		packageChangeKinds: ["Deprecations"],
		packageChangeSummary: "mysql:mysql-connector-java moved to a new artifact.",
		packageEvidenceUrl: "https://central.sonatype.com/artifact/mysql/mysql-connector-java/8.0.33",
	})
	expect(JSON.stringify(unconfirmedReport.findings)).not.toContain("com.mysql:mysql-connector-j")
})

test("a Gradle version is declared unless the project's lock confirms it", async () => {
	startMavenCentral()
	const snapshotFiles = new Map([
		["worker/build.gradle.kts", `dependencies {\n    implementation("${JACKSON}:2.19.0")\n}\n`],
		["worker/src/main/java/com/acme/OrderReader.java", orderReader],
	])
	const declaredReport = await readPackageReport({ snapshotFiles, asOf: AS_OF })
	expect(declaredReport.packageChanges).toMatchObject([
		{
			targetPackageVersion: "2.23.1",
			isDeclaredPackageVersion: true,
			declarationPath: "worker/build.gradle.kts",
			declarationLine: 2,
		},
	])

	// the lock moves the same row to installed
	const lockedReport = await readPackageReport({
		snapshotFiles,
		asOf: AS_OF,
		packageMetadata: [["worker/gradle.lockfile", `${JACKSON}:2.19.0=runtimeClasspath\nempty=\n`]],
	})
	expect(lockedReport.packageChanges).toMatchObject([
		{ installedPackageVersion: "2.19.0", targetPackageVersion: "2.23.1" },
	])
	expect(lockedReport.packageChanges[0]).not.toHaveProperty("isDeclaredPackageVersion")

	// a second project with no lock at the same version keeps the joined change declared
	const partlyLocked = await readPackageReport({
		snapshotFiles: new Map([
			...snapshotFiles,
			["zones/build.gradle.kts", `dependencies {\n    implementation("${JACKSON}:2.19.0")\n}\n`],
		]),
		asOf: AS_OF,
		packageMetadata: [["worker/gradle.lockfile", `${JACKSON}:2.19.0=runtimeClasspath\nempty=\n`]],
	})
	expect(partlyLocked.packageChanges).toMatchObject([
		{ isDeclaredPackageVersion: true, declaringWorkspacePaths: ["worker", "zones"] },
	])
})

const bootPom = `<project>
	<parent>
		<groupId>org.springframework.boot</groupId>
		<artifactId>spring-boot-starter-parent</artifactId>
		<version>3.5.0</version>
	</parent>
	<artifactId>api</artifactId>
	<dependencies>
		<dependency>
			<groupId>com.fasterxml.jackson.core</groupId>
			<artifactId>jackson-databind</artifactId>
		</dependency>
	</dependencies>
</project>
`

test("a new major version of a parent is a review at its declaration and never an adoption", async () => {
	const bootParent = "org.springframework.boot:spring-boot-starter-parent"
	startMavenCentral({
		versionLists: { [bootParent]: ["3.5.0", "3.5.1", "4.2.1"] },
		stubPoms: {
			[`${bootParent}:4.2.1`]: { packaging: "pom", lastModified: "Thu, 17 Dec 2026 10:00:00 GMT" },
		},
	})
	const { packageChanges, findings: packageFindings } = await readPackageReport({
		snapshotFiles: new Map([["pom.xml", bootPom]]),
		asOf: AS_OF,
	})
	expect(packageChanges).toMatchObject([
		{
			packageName: bootParent,
			installedPackageVersion: "3.5.0",
			targetPackageVersion: "4.2.1",
			packageChangeKinds: ["Breaking changes"],
			packageCallSites: [],
			packageEvidenceUrl:
				"https://central.sonatype.com/artifact/org.springframework.boot/spring-boot-starter-parent/4.2.1",
			isPackageMigrationPlanRequired: true,
		},
	])
	expect(packageFindings).toMatchObject([{ filePath: "pom.xml", focusLine: 2, findingType: "reviewPackageChange" }])
})

test("Maven Central that stays down is asked once and leaves the npm change with its Fix Prompt", async () => {
	const snapshotFiles = new Map([...mavenFiles, ...npmFiles, ["boot/pom.xml", bootPom]])
	const npmLock = JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })
	const packageMetadata: [string, string][] = [["package-lock.json", npmLock]]
	startMavenCentral()
	const mixedReport = await readPackageReport({ snapshotFiles, packageMetadata, asOf: AS_OF })
	expect(new Set(mixedReport.packageChanges.map((packageChange) => packageChange.ecosystem ?? "npm"))).toEqual(
		new Set(["npm", "maven"]),
	)

	// every request below Maven Central fails after its retries
	const listCentralUrls = startMavenCentral({
		repositories,
		toFailureResponse: (url) => (url.startsWith(CENTRAL) ? new Response("down", { status: 503 }) : undefined),
	})
	const packageReport = await readPackageReport({ snapshotFiles, packageMetadata, asOf: AS_OF })
	expect(packageReport.packageChanges).toEqual(
		mixedReport.packageChanges.filter((packageChange) => !packageChange.ecosystem),
	)
	expect(Object.keys(packageReport.fixes)).toHaveLength(1)
	expect(packageReport.unfinishedSubjects).toEqual([])

	// one reason covers every package, and no second coordinate is asked for
	const outageReasons = packageReport.packageCoverageGaps.map((coverageGap) => coverageGap.packageCoverageReason)
	expect(outageReasons.length).toBeGreaterThan(2)
	expect(outageReasons.filter((outageReason) => !outageReason.endsWith(UNREAD_REGISTRY))).toEqual([])
	expect(new Set(listCentralUrls()).size).toBe(1)
})

test("an outage in a repository of Maven modules alone publishes no numeric score", async () => {
	startMavenCentral({ toFailureResponse: () => new Response("down", { status: 503 }) })
	const packageReport = await readPackageReport({ snapshotFiles: mavenFiles, asOf: AS_OF })
	expect(packageReport.packageChanges).toEqual([])
	expect(packageReport.packageCoverageGaps.length).toBeGreaterThan(0)
	expect(packageReport.unfinishedSubjects).toEqual(["stackHealth"])

	// the report card counts and grades nothing
	const reportCard = toInspectionReportCard({
		inspectionKind: "upgrades",
		findings: [],
		inspectedLineCount: 100,
		fixedCount: 0,
		unfinishedSubjects: packageReport.unfinishedSubjects,
	})
	expect(reportCard).toMatchObject({ isPartial: true, score: null, subjects: [] })
})

test("a build whose only version is unknown publishes no numeric score and asks for nothing", async () => {
	const listCentralUrls = startMavenCentral()
	const unknownPom = `<project><dependencies><dependency><groupId>com.acme</groupId><artifactId>kettle</artifactId><version>\${kettle.version}</version></dependency></dependencies></project>`
	const packageReport = await readPackageReport({ snapshotFiles: new Map([["pom.xml", unknownPom]]), asOf: AS_OF })
	expect(packageReport.packageCoverageGaps).toMatchObject([{ packageName: "com.acme:kettle", filePath: "pom.xml" }])
	expect(packageReport.unfinishedSubjects).toEqual(["stackHealth"])
	expect(listCentralUrls()).toEqual([])

	// a build with no package has nothing to grade, as in every other ecosystem
	const emptyReport = await readPackageReport({
		snapshotFiles: new Map([["pom.xml", "<project></project>"]]),
		asOf: AS_OF,
	})
	expect(emptyReport.packageCoverageGaps).toEqual([
		{ packageCoverageReason: "No direct registry dependencies could be checked." },
	])
	expect(emptyReport.unfinishedSubjects).toEqual([])
})

// a company repository's address with its user and its password
const COMPANY_ADDRESS = "https://build:kettle-word@maven.acme.example/releases"

test.each([
	{
		buildPath: "api/pom.xml",
		buildText: apiPom.replace(
			"<dependencies>",
			`<repositories><repository><id>acme</id><url>${COMPANY_ADDRESS}</url></repository></repositories><dependencies>`,
		),
	},
	{
		buildPath: "api/build.gradle.kts",
		buildText: `repositories { maven("${COMPANY_ADDRESS}") }\ndependencies { implementation("${JACKSON}:2.19.0") }\n`,
	},
])("the company repository that $buildPath declares gets no request and is in no report", async (buildFile) => {
	const { requestedUrls } = stubMavenCentral({ repositories })
	const packageReport = await readPackageReport({
		snapshotFiles: new Map([
			[buildFile.buildPath, buildFile.buildText],
			["api/src/main/java/com/acme/OrderReader.java", orderReader],
		]),
		asOf: AS_OF,
	})
	expect(packageReport.packageChanges.map(({ packageName }) => packageName)).toContain(JACKSON)

	// Maven Central and GitHub get every request
	const requestHosts = new Set(requestedUrls.map((url) => new URL(url).host))
	expect(requestHosts).toEqual(new Set(["repo1.maven.org", "api.github.com"]))
	expect(JSON.stringify([requestedUrls, packageReport])).not.toMatch(/kettle-word|acme\.example/)
})

test("a private repository names no package on Maven Central until a public repository proved its version", async () => {
	const listCentralUrls = startMavenCentral()
	const privateRepository = { snapshotFiles: mavenFiles, asOf: AS_OF, isPrivate: true }
	const unprovenReport = await readPackageReport(privateRepository)
	expect(listCentralUrls()).toEqual([])
	expect(unprovenReport.packageChanges).toEqual([])
	expect(unprovenReport.packageCoverageGaps).toContainEqual({
		packageName: JACKSON,
		packageCoverageReason:
			"Carl skipped the Maven Central lookup because he couldn’t confirm this package version was public.",
	})
	expect(unprovenReport.unfinishedSubjects).toEqual(["stackHealth"])

	// a public repository on the same versions proves them, the moved artifact's new coordinate among them
	const publicReport = await readPackageReport({ ...privateRepository, isPrivate: false })
	const provenReport = await readPackageReport(privateRepository)
	expect(provenReport.packageChanges).toEqual(publicReport.packageChanges)
	expect(provenReport.packageChanges).toHaveLength(2)
})
