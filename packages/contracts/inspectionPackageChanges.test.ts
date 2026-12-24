import { expect, test } from "bun:test"
import {
	inspectionPackageChange,
	inspectionPathExclusion,
	toCurrentPackageVersionLabel,
	toEcosystemManifestName,
	toPackagePageUrl,
	toSourceRootPath,
} from "./inspectionPackageChanges"

// a change that an Inspection stored with no ecosystem
const storedPackageChange = {
	packageName: "pages",
	installedPackageVersion: "1.0.0",
	latestStablePackageVersion: "1.2.0",
	packageVersionPublishedAt: "2026-05-01",
	declaringWorkspacePaths: ["."],
	packageCallSites: [],
	packageChangeKinds: ["New features"],
	packageChangeReason: "pages 1.2.0 adds iteration.",
	packageChangeSummary: "Add iteration to page",
	packageEvidenceUrl: "https://github.com/example/pages/releases/tag/v1.2.0",
	packageChangeImpactScore: 0,
	isPackageMigrationPlanRequired: false,
}

test("a stored change with no ecosystem still reads, and a Go or Cargo change names its own", () => {
	expect(inspectionPackageChange.parse(storedPackageChange).ecosystem).toBeUndefined()
	expect(inspectionPackageChange.parse({ ...storedPackageChange, ecosystem: "go" }).ecosystem).toBe("go")
	expect(inspectionPackageChange.parse({ ...storedPackageChange, ecosystem: "cargo" }).ecosystem).toBe("cargo")
	expect(inspectionPackageChange.safeParse({ ...storedPackageChange, ecosystem: "floppy" }).success).toBe(false)
})

test("a Maven change names its group and artifact, links its page and can be declared only", () => {
	const mavenPackageChange = {
		...storedPackageChange,
		ecosystem: "maven",
		packageName: "com.fasterxml.jackson.core:jackson-databind",
		isDeclaredPackageVersion: true,
		declarationPath: "worker/build.gradle.kts",
		declarationLine: 14,
	}
	expect(inspectionPackageChange.parse(mavenPackageChange)).toMatchObject(mavenPackageChange)
	expect(inspectionPackageChange.parse(storedPackageChange).isDeclaredPackageVersion).toBeUndefined()
	expect(toCurrentPackageVersionLabel(mavenPackageChange)).toBe("Declared 1.0.0")
	expect(toCurrentPackageVersionLabel(storedPackageChange)).toBe("Installed 1.0.0")
	expect(toPackagePageUrl("maven", mavenPackageChange.packageName)).toBe(
		"https://central.sonatype.com/artifact/com.fasterxml.jackson.core/jackson-databind",
	)
	expect(toEcosystemManifestName("maven")).toBe("pom.xml")
})

test("a path below a Java or Kotlin source root keeps its source root, a generated package and its file name", () => {
	// drop the package folders, whatever source set and language the source root names
	expect(toSourceRootPath("services/api/src/main/java/com/acme/adapter/out/persistence/OrderJpaAdapter.java")).toBe(
		"services/api/src/main/java/OrderJpaAdapter.java",
	)
	expect(toSourceRootPath("src/commonMain/kotlin/com/acme/port/out/OrderPort.kt")).toBe(
		"src/commonMain/kotlin/OrderPort.kt",
	)
	expect(toSourceRootPath("src/main/java/com/acme/generated/proto/OrderProto.java")).toBe(
		"src/main/java/generated/OrderProto.java",
	)
	expect(toSourceRootPath("src/main/java/com/acme/out/")).toBe("src/main/java/")

	// return a path with no source root unchanged
	const pathsWithoutSourceRoot = [
		"src/com/acme/out/Writer.java",
		"src/main/resources/static/vendor/app.js",
		"build/classes/com/acme/BuildPlan.class",
		"src/main/java",
	]
	expect(pathsWithoutSourceRoot.map(toSourceRootPath)).toEqual(pathsWithoutSourceRoot)
})

test("a PHP path drops its namespace folders and keeps each folder that names a category", () => {
	// drop a folder that starts with a capital letter
	expect(toSourceRootPath("app/Evaluation/Score.php")).toBe("app/Score.php")
	expect(toSourceRootPath("src/Build/Output/Plan.phtml")).toBe("src/Plan.phtml")

	// keep generated code, fixtures, snapshots and tests in any letter case, a folder in lower case and the file name
	const keptPaths = [
		"app/Generated/OrderClient.php",
		"Tests/Fixtures/BrokenOrder.php",
		"tests/Snapshots/order.php",
		"build/tools.php",
		"Vendor.php",
	]
	expect(keptPaths.map(toSourceRootPath)).toEqual(keptPaths)
	// keep a file of another language whole
	expect(toSourceRootPath("src/Build/plan.ts")).toBe("src/Build/plan.ts")

	// keep a stored finding below a namespace folder, and drop one of another language
	expect(inspectionPathExclusion("app/Evaluation/Score.php")).toBeUndefined()
	expect(inspectionPathExclusion("src/Build/plan.ts")).toBe("generated")
})

test("the path filter reads a folder below a source root as a package and keeps every other rule", () => {
	// keep the packages named like build output, an example, a vendored folder and a fixture
	const packagePaths = [
		"src/main/java/com/acme/adapter/out/persistence/OrderJpaAdapter.java",
		"src/main/kotlin/com/acme/port/out/OrderPort.kt",
		"src/main/java/com/acme/build/BuildPlan.java",
		"src/main/java/com/acme/target/Target.java",
		"src/main/java/com/example/demo/DemoApplication.java",
		"src/main/java/com/acme/vendor/VendorService.java",
		"src/main/java/com/acme/fixtures/FixtureLoader.java",
	]
	expect(packagePaths.map(inspectionPathExclusion)).toEqual(packagePaths.map(() => undefined))

	// exclude a generated package, a file name rule, a layout with no source root and a folder above the root
	expect(inspectionPathExclusion("src/main/java/com/acme/generated/OrderProto.java")).toBe("generated")
	expect(inspectionPathExclusion("src/main/kotlin/com/acme/__generated__/Schema.kt")).toBe("generated")
	expect(inspectionPathExclusion("src/main/java/com/acme/proto/Order.pb.java")).toBe("generated")
	expect(inspectionPathExclusion("src/com/acme/out/Writer.java")).toBe("generated")
	expect(inspectionPathExclusion("build/classes/com/acme/BuildPlan.class")).toBe("generated")
	expect(inspectionPathExclusion("examples/shop/src/main/java/com/acme/Shop.java")).toBe("examples")

	// exclude a folder below the root that no package can be named after
	expect(inspectionPathExclusion("src/main/java/generated-sources/OrderMapperImpl.java")).toBe("generated")
	expect(inspectionPathExclusion("src/test/java/generated-test-sources/OrderChecks.java")).toBe("generated")
	expect(inspectionPathExclusion("src/main/kotlin/.gradle/Accessors.kt")).toBe("generated")
})

test("the path filter excludes the Gradle cache folder and generated source folders, and keeps the gradle folder", () => {
	const excludedPaths = [
		".gradle/8.5/kotlin-dsl/Accessors.kt",
		"app/.gradle/caches/Cached.java",
		"target/generated-sources/annotations/OrderMapperImpl.java",
		"service/generated-sources/OrderMapperImpl.java",
		"service/generated-test-sources/OrderMapperChecks.java",
	]
	expect(excludedPaths.map(inspectionPathExclusion)).toEqual(excludedPaths.map(() => "generated"))
	expect(inspectionPathExclusion("gradle/libs.versions.toml")).toBeUndefined()
	expect(inspectionPathExclusion("build.gradle")).toBeUndefined()
})
