// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a pom.xml writes its properties this way
import { afterEach, expect, test } from "bun:test"
import { restoreMavenCentral, stubMavenCentral } from "./mavenCentralTestFixtures"
import { MAX_PUBLISHED_POMS } from "./mavenPomReader"
import {
	decideVersions,
	KETTLE,
	SAMOVAR,
	toCoordinate,
	toImport,
	toManagedPom,
	toManagement,
	toPomText,
} from "./mavenPomTestFixtures"

const JACKSON = "com.fasterxml.jackson.core:jackson-databind"

afterEach(restoreMavenCentral)

const springParent = `<parent>${toCoordinate("org.springframework.boot:spring-boot-starter-parent", "3.5.0")}<relativePath/></parent>`
const toManaged = (packageName: string, packageVersion: string): string =>
	`<dependency>${toCoordinate(packageName, packageVersion)}</dependency>`
test("the Spring Boot parent decides versions that its BOM and its 44 imported BOMs manage", async () => {
	const registryStub = stubMavenCentral()
	const versionDecisions = await decideVersions({
		files: { "pom.xml": toPomText(springParent, "<artifactId>orders</artifactId>") },
		packageNames: [
			"org.springframework.boot:spring-boot-starter-web",
			"org.hibernate.orm:hibernate-core",
			JACKSON,
			"org.springframework:spring-webmvc",
			"io.projectreactor:reactor-core",
			"org.testcontainers:postgresql",
		],
	})
	expect(
		Object.values(versionDecisions).map(
			(versionDecision) => versionDecision && "packageVersion" in versionDecision && versionDecision.packageVersion,
		),
	).toEqual(["3.5.0", "6.6.15.Final", "2.19.0", "6.2.7", "3.7.6", "1.21.0"])

	// each version cites the parent and names the property that a build can set
	expect(versionDecisions[JACKSON]).toEqual({
		packageVersion: "2.19.0",
		versionDeclaration: {
			filePath: "pom.xml",
			line: 2,
			versionManager: {
				managerKind: "parent",
				packageName: "org.springframework.boot:spring-boot-starter-parent",
				packageVersion: "3.5.0",
				versionPropertyName: "jackson-bom.version",
			},
		},
	})
	// the last BOM decides the last version, so the read reached every import inside the limit
	expect(registryStub.requestedUrls.some((url) => url.includes("testcontainers-bom"))).toBe(true)
	expect(registryStub.requestedUrls.length).toBeLessThan(MAX_PUBLISHED_POMS)
	expect(new Set(registryStub.requestedUrls).size).toBe(registryStub.requestedUrls.length)
})

test("the reads stop at the BOM that decides the last version", async () => {
	const registryStub = stubMavenCentral()
	await decideVersions({ files: { "pom.xml": toPomText(springParent) }, packageNames: [JACKSON] })
	expect(registryStub.requestedUrls.some((url) => url.includes("jackson-bom"))).toBe(true)
	expect(registryStub.requestedUrls.some((url) => url.includes("spring-framework-bom"))).toBe(false)
	expect(registryStub.requestedUrls.length).toBeLessThan(25)
})

test("a child's property changes the BOM that its parent imports", async () => {
	stubMavenCentral()
	const propertiesElement = "<properties><jackson-bom.version>2.19.1</jackson-bom.version></properties>"
	const versionDecisions = await decideVersions({
		files: { "pom.xml": toPomText(springParent, propertiesElement) },
		packageNames: [JACKSON],
	})
	expect(versionDecisions[JACKSON]).toEqual({
		packageVersion: "2.19.1",
		versionDeclaration: {
			filePath: "pom.xml",
			line: 3,
			versionManager: {
				managerKind: "bom",
				packageName: "com.fasterxml.jackson:jackson-bom",
				packageVersion: "2.19.1",
			},
		},
	})
})

test("an imported BOM ignores the importing project's properties", async () => {
	stubMavenCentral()
	const versionDecisions = await decideVersions({
		files: {
			"pom.xml": toPomText(
				"<properties><jackson-bom.version>2.19.1</jackson-bom.version></properties>",
				toManagement(toImport("org.springframework.boot:spring-boot-dependencies", "3.5.0")),
			),
		},
		packageNames: [JACKSON],
	})
	expect(versionDecisions[JACKSON]).toEqual({
		packageVersion: "2.19.0",
		versionDeclaration: {
			filePath: "pom.xml",
			line: 3,
			versionManager: {
				managerKind: "bom",
				packageName: "org.springframework.boot:spring-boot-dependencies",
				packageVersion: "3.5.0",
			},
		},
	})
})

test("a module's own entry wins over an import, and an earlier import wins over a later one", async () => {
	stubMavenCentral({
		stubPoms: {
			"com.acme:first-bom:1.0": { managedDependencies: [toManagedPom(JACKSON, "2.19.0"), toManagedPom(KETTLE, "1.1")] },
			"com.acme:second-bom:1.0": { managedDependencies: [toManagedPom(KETTLE, "1.2"), toManagedPom(SAMOVAR, "3.0")] },
		},
	})
	const versionDecisions = await decideVersions({
		files: {
			"pom.xml": toPomText(
				toManagement(toImport("com.acme:first-bom", "1.0"), toImport("com.acme:second-bom", "1.0")),
				"",
			).replace("</dependencies>", `\n${toManaged(JACKSON, "2.18.0")}</dependencies>`),
		},
		packageNames: [JACKSON, KETTLE, SAMOVAR],
	})
	expect(versionDecisions[JACKSON]).toEqual({
		packageVersion: "2.18.0",
		versionDeclaration: { filePath: "pom.xml", line: 3 },
	})
	expect(versionDecisions[KETTLE]).toMatchObject({ packageVersion: "1.1" })
	expect(versionDecisions[SAMOVAR]).toMatchObject({
		packageVersion: "3.0",
		versionDeclaration: { line: 2, versionManager: { packageName: "com.acme:second-bom" } },
	})
})

test("the modules of one repository read their parent and their BOM from its files", async () => {
	const registryStub = stubMavenCentral()
	const versionDecisions = await decideVersions({
		files: {
			"pom.xml": toPomText(
				toCoordinate("com.acme:orders-parent", "${revision}"),
				"<properties><revision>7.0</revision><kettle.version>1.4</kettle.version></properties>",
				toManagement(toImport("com.acme:orders-bom", "${project.version}")),
			),
			"bom/pom.xml": toPomText(toCoordinate("com.acme:orders-bom", "7.0"), toManagement(toManaged(SAMOVAR, "3.1"))),
			"api/pom.xml": toPomText(
				`<parent>${toCoordinate("com.acme:orders-parent", "${revision}")}</parent>`,
				"<artifactId>orders-api</artifactId>",
				toManagement(toManaged(KETTLE, "${kettle.version}")),
			),
		},
		pomPaths: ["api/pom.xml"],
		packageNames: [KETTLE, SAMOVAR],
	})
	// the property and the BOM's own entry decide, each in its own file
	expect(versionDecisions).toEqual({
		[KETTLE]: { packageVersion: "1.4", versionDeclaration: { filePath: "pom.xml", line: 3 } },
		[SAMOVAR]: { packageVersion: "3.1", versionDeclaration: { filePath: "bom/pom.xml", line: 3 } },
	})
	expect(registryStub.requestedUrls).toEqual([])
})

test("a relativePath that leads to another artifact is no parent", async () => {
	stubMavenCentral()
	const versionDecisions = await decideVersions({
		files: {
			"pom.xml": toPomText(toCoordinate("com.acme:all-modules", "1.0"), toManagement(toManaged(JACKSON, "2.9.0"))),
			"api/pom.xml": toPomText(springParent.replace("<relativePath/>", ""), "<artifactId>api</artifactId>"),
		},
		pomPaths: ["api/pom.xml"],
		packageNames: [JACKSON],
	})
	expect(versionDecisions[JACKSON]).toMatchObject({
		packageVersion: "2.19.0",
		versionDeclaration: { filePath: "api/pom.xml" },
	})
})

test("a parent that cannot be read leaves only the versions that need it unknown", async () => {
	stubMavenCentral()
	const versionDecisions = await decideVersions({
		files: {
			"pom.xml": toPomText(
				`<parent>${toCoordinate("com.acme:company-parent", "12")}</parent>`,
				toManagement(toManaged(KETTLE, "1.4"), toManaged(SAMOVAR, "${samovar.version}")),
			),
		},
		packageNames: [KETTLE, SAMOVAR, JACKSON],
	})
	const packageCoverageReason = "Couldn’t read com.acme:company-parent 12. Maven Central did not list this package."
	expect(versionDecisions).toEqual({
		[KETTLE]: { packageVersion: "1.4", versionDeclaration: { filePath: "pom.xml", line: 3 } },
		[SAMOVAR]: { packageCoverageReason },
		[JACKSON]: { packageCoverageReason },
	})
})

test("a private version inside a public BOM's coordinate never leaves", async () => {
	const registryStub = stubMavenCentral()
	const packageNames = [JACKSON, "org.hibernate.orm:hibernate-core"]
	const privateBuild = {
		"pom.xml": toPomText(
			springParent,
			"<properties><jackson-bom.version>2.19.0-acme-1</jackson-bom.version></properties>",
		),
	}
	// a public repository's read proves the parent, its BOM and every import
	await decideVersions({
		files: { "pom.xml": toPomText(springParent) },
		packageNames: ["org.testcontainers:postgresql"],
	})
	const requestCount = registryStub.requestedUrls.length

	// Hibernate comes from the parent's own BOM. Jackson needs the private one
	const versionDecisions = await decideVersions({ files: privateBuild, packageNames, isRepositoryPublic: false })
	expect(versionDecisions["org.hibernate.orm:hibernate-core"]).toMatchObject({ packageVersion: "6.6.15.Final" })
	expect(versionDecisions[JACKSON]).toEqual({
		packageCoverageReason:
			"Couldn’t read com.fasterxml.jackson:jackson-bom 2.19.0-acme-1. Carl skipped the Maven Central lookup because he couldn’t confirm this package version was public.",
	})
	expect(registryStub.requestedUrls).toHaveLength(requestCount)
	expect(registryStub.requestedUrls.join("\n")).not.toContain("acme")
})

test.each([
	["a range", "[2.17,2.20)"],
	["a word that names the newest version", "LATEST"],
	["a property with no value", "${jackson.version}"],
	["a property that names itself", "${loop.version}"],
])("%s leaves the version unknown", async (_label, packageVersion) => {
	stubMavenCentral()
	const versionDecisions = await decideVersions({
		files: {
			"pom.xml": toPomText(
				"<properties><loop.version>${loop.version}</loop.version></properties>",
				toManagement(toManaged(JACKSON, packageVersion)),
			),
		},
		packageNames: [JACKSON],
	})
	expect(versionDecisions[JACKSON]).toEqual({
		packageCoverageReason: "The build files don’t name one exact version of this package.",
	})
})

test("a property that repeats another one many times ends as an unknown version", async () => {
	stubMavenCentral()
	// seven levels of one hundred names each would write 10^14 texts
	const propertyElements = Array.from({ length: 7 }, (_, i) => `<p${i}>${`\${p${i + 1}}`.repeat(100)}</p${i}>`)
	const versionDecisions = await decideVersions({
		files: {
			"pom.xml": toPomText(
				`<properties>${propertyElements.join("")}<p7>1</p7></properties>`,
				toManagement(toManaged(JACKSON, "${p0}")),
			),
		},
		packageNames: [JACKSON],
	})
	expect(versionDecisions[JACKSON]).toHaveProperty("packageCoverageReason")
})
