// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a pom.xml writes its properties this way
import { afterEach, beforeEach, expect, test } from "bun:test"
import type { JvmDependencies } from "./jvmDependencyRows"
import { createMavenCentralReader } from "./mavenCentralReader"
import { restoreMavenCentral, stubMavenCentral } from "./mavenCentralTestFixtures"
import { readMavenDependencies } from "./mavenDependencies"
import type { PackageDependency } from "./packageDependencies"
import type { PackageRegistryStub } from "./packageRegistryTestFixtures"
import { readTestSource } from "./sourceReadTestFixtures"

const JACKSON = "com.fasterxml.jackson.core:jackson-databind"
const JACKSON_ELEMENT = "<groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId>"
const SPRING_PARENT =
	"<parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.5.0</version><relativePath/></parent>"

let registryStub: PackageRegistryStub
beforeEach(() => {
	registryStub = stubMavenCentral()
})
afterEach(restoreMavenCentral)

// read pom.xml files that each hold one element on a line, so the first element is on line 2
async function readPoms(
	elementsByPath: Record<string, string[]>,
	wrapperPaths: string[] = [],
): Promise<JvmDependencies> {
	const files = new Map(
		Object.entries(elementsByPath).map(([path, pomElements]) => [
			path,
			["<project>", ...pomElements, "</project>"].join("\n"),
		]),
	)
	const { packageManifests } = readTestSource(files, "upgrades")
	for (const wrapperPath of wrapperPaths) {
		files.set(wrapperPath, "#!/bin/sh")
	}
	return readMavenDependencies({
		files,
		packageManifests,
		mavenCentralReader: createMavenCentralReader({ isRepositoryPublic: true }),
	})
}

function toVersionLines({ dependencies }: JvmDependencies): Record<string, string> {
	return Object.fromEntries(
		[...dependencies].map(([dependencyKey, { installedPackageVersion, declarationPath, declarationLine }]) => [
			dependencyKey,
			`${installedPackageVersion} at ${declarationPath}:${declarationLine}`,
		]),
	)
}

test("a module's dependency is cited at its own line with the facts of its workspace", async () => {
	const mavenDependencies = await readPoms(
		{
			"orders/pom.xml": [
				"<properties><maven.compiler.release>21</maven.compiler.release></properties>",
				`<dependencies>\n<dependency>${JACKSON_ELEMENT}<version>2.19.0</version></dependency></dependencies>`,
			],
		},
		["orders/mvnw"],
	)
	expect(mavenDependencies.packageCoverageGaps).toEqual([])
	expect([...mavenDependencies.dependencies.values()]).toEqual([
		{
			ecosystem: "maven",
			packageName: JACKSON,
			installedPackageVersion: "2.19.0",
			workspace: "orders",
			packageCallSites: [],
			declarationPath: "orders/pom.xml",
			declarationLine: 4,
			javaRelease: 21,
			buildRootFolder: "orders",
			packageManager: "maven",
			workspaceCheckCommands: ["./mvnw -q verify"],
			node: null,
			peers: {},
			hasPublicPackageArchive: false,
		} satisfies PackageDependency,
	])
})

test("a property decides a version, and the parent and a BOM are packages of the file that names them", async () => {
	const mavenDependencies = await readPoms({
		"pom.xml": [
			SPRING_PARENT,
			"<groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version>",
			"<properties><guava.version>33.4.0-jre</guava.version><jackson-bom.version>2.19.1</jackson-bom.version></properties>",
			"<dependencyManagement><dependencies>",
			"<dependency><groupId>com.fasterxml.jackson</groupId><artifactId>jackson-bom</artifactId><version>2.19.0</version><type>pom</type><scope>import</scope></dependency>",
			"</dependencies></dependencyManagement>",
		],
		"api/pom.xml": [
			"<parent><groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version></parent>",
			"<artifactId>api</artifactId>",
			"<dependencies>",
			"<dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><version>${guava.version}</version></dependency>",
			`<dependency>${JACKSON_ELEMENT}</dependency>`,
			"</dependencies>",
		],
	})
	expect(mavenDependencies.packageCoverageGaps).toEqual([])
	expect(toVersionLines(mavenDependencies)).toEqual({
		"maven:.:org.springframework.boot:spring-boot-starter-parent": "3.5.0 at pom.xml:2",
		"maven:.:com.fasterxml.jackson:jackson-bom": "2.19.0 at pom.xml:6",
		"maven:api:com.google.guava:guava": "33.4.0-jre at pom.xml:4",
		[`maven:api:${JACKSON}`]: "2.19.0 at pom.xml:6",
	})

	// the BOM that the parent imports is not the parent's version of it. the module's own import wins
	expect(mavenDependencies.dependencies.get(`maven:api:${JACKSON}`)?.versionManager).toEqual({
		managerKind: "bom",
		packageName: "com.fasterxml.jackson:jackson-bom",
		packageVersion: "2.19.0",
	})
	expect(
		[...mavenDependencies.dependencies.values()]
			.filter(({ isParentOrBom }) => isParentOrBom)
			.map(({ workspace }) => workspace),
	).toEqual([".", "."])
})

test("a module of the repository, a test or system package and a second classifier add nothing", async () => {
	const mavenDependencies = await readPoms({
		"pom.xml": [
			"<groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version><packaging>pom</packaging>",
			"<dependencyManagement><dependencies><dependency><groupId>org.mockito</groupId><artifactId>mockito-core</artifactId><version>5.17.0</version><scope>test</scope></dependency></dependencies></dependencyManagement>",
		],
		"api/pom.xml": [
			"<parent><groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version></parent>",
			"<artifactId>api</artifactId>",
			"<dependencies>",
			`<dependency>${JACKSON_ELEMENT}<version>2.19.0</version></dependency>`,
			`<dependency>${JACKSON_ELEMENT}<version>2.19.0</version><classifier>sources</classifier></dependency>`,
			"<dependency><groupId>${project.groupId}</groupId><artifactId>domain</artifactId><version>${project.version}</version></dependency>",
			"<dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency>",
			"<dependency><groupId>org.mockito</groupId><artifactId>mockito-core</artifactId></dependency>",
			"<dependency><groupId>com.acme</groupId><artifactId>scale-driver</artifactId><version>1.0</version><scope>system</scope></dependency>",
			"</dependencies>",
		],
		"domain/pom.xml": ["<groupId>com.acme</groupId><artifactId>domain</artifactId><version>1.0</version>"],
	})
	expect(mavenDependencies.packageCoverageGaps).toEqual([])
	expect(toVersionLines(mavenDependencies)).toEqual({ [`maven:api:${JACKSON}`]: "2.19.0 at api/pom.xml:5" })
	expect(registryStub.requestedUrls).toEqual([])
})

test("the last of two properties and the last of two declarations win, as they do in Maven", async () => {
	const mavenDependencies = await readPoms({
		"pom.xml": [
			"<properties><guava.version>32.0.0-jre</guava.version><guava.version>33.4.0-jre</guava.version></properties>",
			"<dependencies>",
			"<dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><version>${guava.version}</version></dependency>",
			`<dependency>${JACKSON_ELEMENT}<version>2.18.0</version></dependency>`,
			`<dependency>${JACKSON_ELEMENT}<version>2.19.0</version></dependency>`,
			// the last scope wins too
			"<dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version></dependency>",
			"<dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency>",
			"</dependencies>",
		],
	})
	expect(toVersionLines(mavenDependencies)).toEqual({
		"maven:.:com.google.guava:guava": "33.4.0-jre at pom.xml:2",
		[`maven:.:${JACKSON}`]: "2.19.0 at pom.xml:6",
	})
})

test("a property can name a scope, a type and a classifier", async () => {
	const mavenDependencies = await readPoms({
		"pom.xml": [
			"<properties><engine.scope>test</engine.scope><bom.scope>import</bom.scope><bom.type>pom</bom.type><jar.kind>sources</jar.kind></properties>",
			"<dependencyManagement><dependencies>",
			"<dependency><groupId>com.fasterxml.jackson</groupId><artifactId>jackson-bom</artifactId><version>2.19.0</version><type>${bom.type}</type><scope>${bom.scope}</scope></dependency>",
			"<dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><version>33.4.0-jre</version><classifier>${jar.kind}</classifier></dependency>",
			"</dependencies></dependencyManagement>",
			"<dependencies>",
			`<dependency>${JACKSON_ELEMENT}</dependency>`,
			"<dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><classifier>sources</classifier></dependency>",
			"<dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>${engine.scope}</scope></dependency>",
			// a scope that nothing sets hides no package
			"<dependency><groupId>commons-io</groupId><artifactId>commons-io</artifactId><version>2.19.0</version><scope>${io.scope}</scope></dependency>",
			"</dependencies>",
		],
	})
	expect(mavenDependencies.packageCoverageGaps).toEqual([])
	expect(toVersionLines(mavenDependencies)).toEqual({
		"maven:.:com.fasterxml.jackson:jackson-bom": "2.19.0 at pom.xml:4",
		[`maven:.:${JACKSON}`]: "2.19.0 at pom.xml:4",
		"maven:.:com.google.guava:guava": "33.4.0-jre at pom.xml:5",
		"maven:.:commons-io:commons-io": "2.19.0 at pom.xml:11",
	})
})

test("a version made of several properties is cited where the POM joins them", async () => {
	const mavenDependencies = await readPoms({
		"pom.xml": [
			"<properties><jackson.major>2</jackson.major><jackson.minor>19</jackson.minor></properties>",
			"<properties><guava.numbers>33.4.0</guava.numbers></properties>",
			"<properties><guava.version>${guava.numbers}-jre</guava.version></properties>",
			"<dependencies>",
			`<dependency>${JACKSON_ELEMENT}<version>\${jackson.major}.\${jackson.minor}.0</version></dependency>`,
			"<dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><version>${guava.version}</version></dependency>",
			"</dependencies>",
		],
	})
	expect(toVersionLines(mavenDependencies)).toEqual({
		[`maven:.:${JACKSON}`]: "2.19.0 at pom.xml:6",
		"maven:.:com.google.guava:guava": "33.4.0-jre at pom.xml:4",
	})
})

test("a module's own property or management changes the version of a package that it takes over", async () => {
	const toParent = (artifactId: string): string =>
		`<parent><groupId>com.acme</groupId><artifactId>${artifactId}</artifactId><version>1.0</version></parent>`
	const toModule = (artifactId: string, ...pomElements: string[]): string[] => [
		toParent(artifactId.includes("-") ? "services" : "orders"),
		`<artifactId>${artifactId}</artifactId>`,
		...pomElements,
	]
	const toJacksonProperty = (packageVersion: string): string =>
		`<properties><jackson.version>${packageVersion}</jackson.version></properties>`
	const mavenDependencies = await readPoms({
		"pom.xml": [
			"<groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version>",
			toJacksonProperty("2.17.0"),
			"<dependencyManagement><dependencies><dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><version>33.4.0-jre</version></dependency></dependencies></dependencyManagement>",
			`<dependencies><dependency>${JACKSON_ELEMENT}<version>\${jackson.version}</version></dependency>`,
			"<dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId></dependency></dependencies>",
		],
		// a module that repeats the version keeps it if the root's version moves, so it gets a row
		"mirror/pom.xml": toModule("mirror", toJacksonProperty("2.17.0")),
		// a module that changes nothing gets no row
		"api/pom.xml": toModule("api", "<properties><owner>orders</owner></properties>"),
		"web/pom.xml": toModule("web"),
		"batch/pom.xml": toModule(
			"batch",
			"<dependencyManagement><dependencies><dependency><groupId>com.google.guava</groupId>",
			"<artifactId>guava</artifactId><version>33.8.0-jre</version></dependency></dependencies></dependencyManagement>",
		),
		// a module below another one can go back to the root's version
		"services/pom.xml": toModule("services", toJacksonProperty("2.19.1")),
		"services/jobs/pom.xml": toModule("services-jobs"),
		"services/mail/pom.xml": toModule("services-mail", toJacksonProperty("2.17.0")),
		// a range leaves the version unknown for the module and the one below it, which is one gap
		"tools/pom.xml": toModule("tools", toJacksonProperty("[2.19,)")),
		"tools/lint/pom.xml": [
			toParent("tools"),
			"<artifactId>lint</artifactId><properties><owner>orders</owner></properties>",
		],
	})
	expect(mavenDependencies.packageCoverageGaps).toEqual([
		{
			packageName: JACKSON,
			filePath: "tools/pom.xml",
			packageCoverageReason: "The build files don’t name one exact version of this package.",
		},
	])
	expect(toVersionLines(mavenDependencies)).toEqual({
		[`maven:.:${JACKSON}`]: "2.17.0 at pom.xml:3",
		"maven:.:com.google.guava:guava": "33.4.0-jre at pom.xml:4",
		[`maven:mirror:${JACKSON}`]: "2.17.0 at mirror/pom.xml:4",
		"maven:batch:com.google.guava:guava": "33.8.0-jre at batch/pom.xml:4",
		[`maven:services:${JACKSON}`]: "2.19.1 at services/pom.xml:4",
		[`maven:services/mail:${JACKSON}`]: "2.17.0 at services/mail/pom.xml:4",
	})
})

test("a module's own version changes a package that its parent declares at the project's version", async () => {
	const mavenDependencies = await readPoms({
		"pom.xml": [
			"<groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version>",
			"<dependencies><dependency><groupId>com.acme.shared</groupId><artifactId>kettle</artifactId><version>${project.version}</version></dependency></dependencies>",
		],
		"api/pom.xml": [
			"<parent><groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version></parent>",
			"<artifactId>api</artifactId><version>2.0</version>",
		],
	})
	expect(toVersionLines(mavenDependencies)).toEqual({
		"maven:.:com.acme.shared:kettle": "1.0 at pom.xml:3",
		"maven:api:com.acme.shared:kettle": "2.0 at pom.xml:3",
	})
})

test("a range, an unknown name and an unmanaged package are gaps with their lines", async () => {
	const { dependencies, packageCoverageGaps } = await readPoms({
		"pom.xml": [
			"<dependencies>",
			`<dependency>${JACKSON_ELEMENT}<version>[2.17,2.20)</version></dependency>`,
			"<dependency><groupId>${acme.group}</groupId><artifactId>kettle</artifactId><version>1.0</version></dependency>",
			"<dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId></dependency>",
			"</dependencies>",
		],
	})
	expect(dependencies.size).toBe(0)
	const inexactVersion = "The build files don’t name one exact version of this package."
	expect(packageCoverageGaps).toEqual([
		{ filePath: "pom.xml", packageCoverageReason: "Line 4: Couldn’t resolve the name of this dependency." },
		{ packageName: JACKSON, filePath: "pom.xml", packageCoverageReason: `Line 3: ${inexactVersion}` },
		{ packageName: "com.google.guava:guava", filePath: "pom.xml", packageCoverageReason: `Line 5: ${inexactVersion}` },
	])
})

test.each([
	["is missing", undefined, "Maven Central did not list this package."],
	["is limited", 429, "Maven Central limited requests for this package."],
])(
	"every module of every build shares one request for a parent that %s",
	async (_label, responseStatus, parentReason) => {
		registryStub = stubMavenCentral({
			toFailureResponse: () =>
				responseStatus
					? new Response("limited", { status: responseStatus, headers: { "Retry-After": "120" } })
					: undefined,
		})
		// name the parent in two modules of one build and in a second build
		const companyModule = [
			"<parent><groupId>com.acme</groupId><artifactId>company-parent</artifactId><version>12</version></parent>",
			`<dependencies><dependency>${JACKSON_ELEMENT}</dependency></dependencies>`,
		]
		const { packageCoverageGaps } = await readPoms({
			"jobs/pom.xml": companyModule,
			"shop/api/pom.xml": companyModule,
			"shop/pom.xml": companyModule,
		})

		// each module names the parent that the version waits for
		const packageCoverageReason = `Line 3: Couldn’t read com.acme:company-parent 12. ${parentReason}`
		expect(packageCoverageGaps).toEqual(
			["jobs/pom.xml", "shop/api/pom.xml", "shop/pom.xml"].map((filePath) => ({
				packageName: JACKSON,
				filePath,
				packageCoverageReason,
			})),
		)
		expect(registryStub.requestedUrls).toHaveLength(1)
	},
)

test("a pom.xml that cannot be parsed is a gap and the other modules stay", async () => {
	const { dependencies, packageCoverageGaps } = await readMavenDependencies({
		files: new Map([
			["api/pom.xml", "<project><dependencies>"],
			["pom.xml", "<project/>"],
		]),
		packageManifests: readTestSource(new Map([["pom.xml", "<project/>"]]), "upgrades").packageManifests,
		mavenCentralReader: createMavenCentralReader({ isRepositoryPublic: true }),
	})
	expect(dependencies.size).toBe(0)
	expect(packageCoverageGaps).toEqual([
		{ filePath: "api/pom.xml", packageCoverageReason: "Couldn’t parse the package manifest." },
	])
})

test.each([
	["Spring Boot's own property", [SPRING_PARENT], 17],
	["a child's value of that property", [SPRING_PARENT, "<properties><java.version>21</java.version></properties>"], 21],
	["the old name of a release", ["<properties><maven.compiler.target>1.8</maven.compiler.target></properties>"], 8],
	["no setting", [], undefined],
])("%s sets the Java release of a workspace", async (_label, pomElements, javaRelease) => {
	const { dependencies } = await readPoms({
		"pom.xml": [
			...pomElements,
			`<dependencies><dependency>${JACKSON_ELEMENT}<version>2.19.0</version></dependency></dependencies>`,
		],
	})
	expect(dependencies.get(`maven:.:${JACKSON}`)?.javaRelease).toBe(javaRelease)
	expect(dependencies.get(`maven:.:${JACKSON}`)?.workspaceCheckCommands).toEqual(["mvn -q verify"])
})
