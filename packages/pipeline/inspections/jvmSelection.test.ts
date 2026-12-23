// the Java and Kotlin selection tests. they cover the source-root rule, the build output and test rules for each kind,
// and the Maven and Gradle build files that Tech Stack reads at the estimate and at the pin
import { expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { toInspectableFiles } from "./inspectableFiles"
import { isInspectionSupportPath, selectInspectionFiles } from "./inspectionFilePriority"
import { isJvmTest } from "./inspectionFileRules"
import { measureRepository, type RepositoryMeasure } from "./measureRepository"
import { findPackageManifestPath, findRootManifestPaths, isJvmBuildFile } from "./packageManifestPaths"
import { hasSupportedWorkspace, selectPackageMetadata } from "./pinnedPackageChangeRead"
import type { RepositoryReader, RepositoryTreeEntry } from "./repositoryReader"

// the packages below a source root whose names match a folder rule, and a package named test
const PACKAGE_PATHS = [
	"src/main/java/com/acme/adapter/out/persistence/OrderJpaAdapter.java",
	"src/main/kotlin/com/acme/port/out/OrderPort.kt",
	"src/main/java/com/acme/build/BuildPlan.java",
	"src/main/java/com/acme/target/Target.java",
	"src/main/java/com/example/demo/DemoApplication.java",
	"src/main/java/com/acme/vendor/VendorService.java",
	"src/main/java/com/acme/test/Probe.java",
]

// a generated package, a layout with no source root, and build output above a source root
const FOLDER_RULE_PATHS = [
	"src/main/java/com/acme/generated/OrderProto.java",
	"src/main/kotlin/com/acme/__generated__/Schema.kt",
	"src/com/acme/out/Writer.java",
	"build/generated/src/main/java/com/acme/BuildPlan.java",
	"examples/shop/src/main/java/com/acme/Shop.java",
]

// Maven and Gradle build output, the Gradle cache folder and generated source folders
const BUILD_OUTPUT_PATHS = [
	"target/classes/com/acme/Order.java",
	"build/generated/source/kapt/main/com/acme/OrderMapperImpl.java",
	"out/production/classes/com/acme/Order.java",
	".gradle/8.5/kotlin-dsl/accessors/Accessors.kt",
	"app/.gradle/caches/Cached.java",
	"target/generated-sources/annotations/com/acme/OrderMapperImpl.java",
	"service/generated-sources/com/acme/OrderMapperImpl.java",
	"service/generated-test-sources/com/acme/OrderMapperChecks.java",
]

// one file in each test source set, and one test by each name ending in a main source set
const TEST_SOURCE_SET_PATHS = [
	"src/test/java/com/acme/OrderSupport.java",
	"src/androidTest/kotlin/com/acme/CartScreen.kt",
	"src/integrationTest/java/com/acme/OrderFlow.java",
	"src/testFixtures/kotlin/com/acme/Orders.kt",
]
const TEST_NAME_PATHS = [
	"src/main/java/com/acme/OrderServiceTest.java",
	"src/main/kotlin/com/acme/OrderTests.kt",
	"src/main/java/com/acme/OrderTestCase.java",
	"src/main/java/com/acme/OrderIT.java",
	"src/main/kotlin/com/acme/OrderITCase.kt",
]

// names that only look like tests, and a package named test
const PRODUCTION_PATHS = [
	"src/main/java/com/acme/Contest.java",
	"src/main/java/com/acme/KIT.java",
	"src/main/kotlin/com/acme/Latest.kt",
	"src/main/java/com/acme/test/Probe.java",
]

// list tree entries of one small size
function toTreeEntries(filePaths: string[]): RepositoryTreeEntry[] {
	return filePaths.map((path) => ({ path, size: 10 }))
}

// list the sorted paths that a kind selects from a tree, for the whole repository
function toSelectedPaths(
	inspectionKind: (typeof inspectionKinds)[number],
	treeEntries: RepositoryTreeEntry[],
): string[] {
	const { files } = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind })
	return files.map((selectedFile) => selectedFile.path).sort()
}

// measure a tree for Tech Stack as the preview and the creation check do
async function measureStack(filePaths: string[], modulePaths: string[] | null = null): Promise<RepositoryMeasure> {
	const reader = {
		listTree: async () => toTreeEntries(filePaths),
		readFiles: async () => new Map<string, string>(),
	} as unknown as RepositoryReader
	const repository = { githubOwner: "acme", githubName: "orders" }
	return measureRepository({ reader, inspectionKind: "upgrades", repository, commitSha: "abc", modulePaths })
}

for (const inspectionKind of inspectionKinds) {
	test(`${inspectionKind} reads a package below a Java or Kotlin source root and keeps the other folder rules`, () => {
		// select the packages named like build output, an example, a vendored folder and a test folder
		const treeEntries = toTreeEntries(["pom.xml", ...PACKAGE_PATHS, ...FOLDER_RULE_PATHS])
		expect(toSelectedPaths(inspectionKind, treeEntries)).toEqual(["pom.xml", ...PACKAGE_PATHS].sort())
		// read every package in the ordinary reading order
		expect(PACKAGE_PATHS.filter(isInspectionSupportPath)).toEqual([])
	})

	test(`${inspectionKind} leaves out Maven and Gradle build output, the Gradle cache and generated sources`, () => {
		const treeEntries = toTreeEntries([...BUILD_OUTPUT_PATHS, "src/main/java/com/acme/Order.java"])
		expect(toSelectedPaths(inspectionKind, treeEntries)).toEqual(["src/main/java/com/acme/Order.java"])
	})

	test(`${inspectionKind} applies its test rule to the Java and Kotlin test source sets and test names`, () => {
		// Performance and Tech Stack leave tests out. Quality and Security read them
		const testPaths = [...TEST_SOURCE_SET_PATHS, ...TEST_NAME_PATHS]
		const treeEntries = toTreeEntries([...testPaths, ...PRODUCTION_PATHS])
		const shouldReadTests = inspectionKind === "quality" || inspectionKind === "security"
		const expectedPaths = shouldReadTests ? [...testPaths, ...PRODUCTION_PATHS] : PRODUCTION_PATHS
		expect(toSelectedPaths(inspectionKind, treeEntries)).toEqual([...expectedPaths].sort())
	})
}

test("the stored path filter reads a package below a source root and keeps the generated and build output rules", () => {
	// keep a stored finding and package evidence below a package named out, build, target, demo or vendor
	expect(PACKAGE_PATHS.map(inspectionPathExclusion)).toEqual(PACKAGE_PATHS.map(() => undefined))
	expect(inspectionPathExclusion("src/main/java/com/acme/adapter/out/OrderClient.java")).toBeUndefined()
	// drop what a generated package, a missing source root or a folder above the source root excludes
	expect(FOLDER_RULE_PATHS.map(inspectionPathExclusion)).toEqual([
		"generated",
		"generated",
		"generated",
		"generated",
		"examples",
	])
	expect(inspectionPathExclusion("build/classes/com/acme/BuildPlan.class")).toBe("generated")
	expect(BUILD_OUTPUT_PATHS.map(inspectionPathExclusion)).toEqual(BUILD_OUTPUT_PATHS.map(() => "generated"))
})

test("a file name rule applies below a source root", () => {
	const generatedByName = "src/main/java/com/acme/proto/Order.pb.java"
	expect(inspectionPathExclusion(generatedByName)).toBe("generated")
	expect(toSelectedPaths("quality", toTreeEntries([generatedByName]))).toEqual([])
})

test("a package named like an example, a build folder or a test reads before real support code", () => {
	// rank the packages with production code, ahead of a test source set and a real examples folder
	const productionPaths = [
		"src/main/java/com/acme/dist/Distribution.java",
		"src/main/java/com/acme/docs/DocsController.java",
		"src/main/java/com/acme/mocks/MockExam.java",
		"src/main/java/com/example/demo/DemoApplication.java",
	]
	const supportPaths = ["src/test/java/com/acme/OrderSupport.java", "examples/shop/Shop.java"]
	const { files } = selectInspectionFiles(toTreeEntries([...supportPaths, ...productionPaths].reverse()), 1_000)
	expect(files.map((selectedFile) => selectedFile.path)).toEqual([...productionPaths, ...supportPaths])
})

test("the Gradle settings files read first with the other project manifests", () => {
	// rank the build and settings files ahead of the source that they govern
	const manifestPaths = ["build.gradle", "build.gradle.kts", "pom.xml", "settings.gradle", "settings.gradle.kts"]
	const sourcePath = "app/src/main/java/com/acme/Order.java"
	const { files } = selectInspectionFiles(toTreeEntries([sourcePath, ...manifestPaths]), 1_000)
	expect(files.map((selectedFile) => selectedFile.path)).toEqual([...manifestPaths, sourcePath])
})

test("a Java or Kotlin test is a test source set or one of five name endings", () => {
	// count IT only after a lowercase letter or a digit, and a test folder only directly below src
	expect([...TEST_SOURCE_SET_PATHS, ...TEST_NAME_PATHS].filter((path) => !isJvmTest(path))).toEqual([])
	expect(isJvmTest("src/main/java/com/acme/Order2IT.java")).toBe(true)
	expect(PRODUCTION_PATHS.filter(isJvmTest)).toEqual([])
	expect(isJvmTest("src/main/java/com/acme/SUITCase.java")).toBe(false)
	expect(isJvmTest("src/main/kotlin/com/acme/OrderTest.kts")).toBe(false)
	expect(isJvmTest("app/integrationTest/java/com/acme/OrderFlow.java")).toBe(false)
	// keep a test source set's other files with its tests, and its tests behind production code
	expect(isJvmTest("src/integrationTest/resources/application.yml")).toBe(true)
	expect([...TEST_SOURCE_SET_PATHS, ...TEST_NAME_PATHS].every(isInspectionSupportPath)).toBe(true)
	expect(PRODUCTION_PATHS.filter(isInspectionSupportPath)).toEqual([])
})

test("Tech Stack keeps a build file with test dependencies and leaves out the test calls", () => {
	const filePaths = ["build.gradle.kts", "src/main/kotlin/com/acme/App.kt", "src/test/kotlin/com/acme/AppTest.kt"]
	expect(toSelectedPaths("upgrades", toTreeEntries(filePaths))).toEqual(filePaths.slice(0, 2))
})

test("Tech Stack is offered for a Maven module and for a Gradle project", async () => {
	// offer a single module, a module below a parent and a project that the root build file governs
	const mavenPaths = ["pom.xml", "orders/pom.xml", "orders/src/main/java/com/acme/Order.java"]
	expect(await measureStack(["pom.xml", "src/main/java/com/acme/Order.java"])).toMatchObject({
		supportsPackageChanges: true,
		unsupportedWorkspaces: [],
	})
	expect(await measureStack(mavenPaths)).toMatchObject({ supportsPackageChanges: true, unsupportedWorkspaces: [] })
	const gradlePaths = [
		"settings.gradle.kts",
		"build.gradle.kts",
		"app/build.gradle.kts",
		"app/src/main/kotlin/com/acme/App.kt",
		"lib/src/main/java/com/acme/Lib.java",
	]
	expect(await measureStack(gradlePaths)).toMatchObject({ supportsPackageChanges: true, unsupportedWorkspaces: [] })
	expect(await measureStack(["build.gradle", "src/main/java/com/acme/Order.java"])).toMatchObject({
		supportsPackageChanges: true,
		unsupportedWorkspaces: [],
	})

	// apply the same rule to a picked module and to the pinned read
	expect(await measureStack(gradlePaths, ["lib"])).toMatchObject({ supportsPackageChanges: true })
	for (const filePaths of [mavenPaths, gradlePaths]) {
		const treeEntries = toTreeEntries(filePaths)
		expect(hasSupportedWorkspace(filePaths, findRootManifestPaths(filePaths, treeEntries), treeEntries)).toBe(true)
	}
})

test("Tech Stack is refused for Java or Kotlin source that no build file governs", async () => {
	// a settings file, a version catalog and a Gradle lock qualify no workspace
	const sourcePaths = ["service/src/main/java/com/acme/Order.java", "service/src/main/kotlin/com/acme/Cart.kt"]
	const metadataPaths = ["settings.gradle", "gradle/libs.versions.toml", "gradle.lockfile", "gradle.properties"]
	for (const filePaths of [sourcePaths, [...metadataPaths, ...sourcePaths]]) {
		expect(await measureStack(filePaths)).toMatchObject({
			supportsPackageChanges: false,
			unsupportedWorkspaces: ["service"],
		})
		const treeEntries = toTreeEntries(filePaths)
		expect(hasSupportedWorkspace(filePaths, findRootManifestPaths(filePaths, treeEntries), treeEntries)).toBe(false)
	}

	// a build file with no source, a sibling's build file and an oversized build file qualify none either
	expect(await measureStack(["build.gradle.kts", "settings.gradle.kts"])).toMatchObject({
		supportsPackageChanges: false,
	})
	expect(await measureStack(["billing/pom.xml", ...sourcePaths])).toMatchObject({
		supportsPackageChanges: false,
		unsupportedWorkspaces: ["service"],
	})
	const oversizedBuildFile = { path: "service/pom.xml", size: 300_000 }
	expect(findRootManifestPaths(sourcePaths, [oversizedBuildFile, ...toTreeEntries(sourcePaths)])).toEqual([])
})

test("a Java or Kotlin file belongs to the nearest Maven or Gradle build file above it", () => {
	const manifestPaths = new Set(["pom.xml", "orders/build.gradle.kts", "orders/api/build.gradle", "web/package.json"])
	const owners = [
		"orders/api/src/main/java/com/acme/Api.java",
		"orders/src/main/kotlin/com/acme/Order.kt",
		"billing/src/main/java/com/acme/Bill.java",
		"orders/scripts/release.main.kts",
		"web/src/app.ts",
	]
	expect(owners.map((filePath) => findPackageManifestPath(filePath, manifestPaths))).toEqual([
		"orders/api/build.gradle",
		"orders/build.gradle.kts",
		"pom.xml",
		"orders/build.gradle.kts",
		"web/package.json",
	])
	// a Gradle script is a build file and never the source that a build file governs
	expect(findPackageManifestPath("orders/build.gradle.kts", manifestPaths)).toBeUndefined()
	expect(findPackageManifestPath("src/main/java/com/acme/Order.java", new Set(["package.json"]))).toBeUndefined()
})

test("a picked module keeps the Maven and Gradle files of the folders above it", () => {
	// a Maven parent, the settings file, the root build file, the properties and the catalog govern the module
	const inheritedPaths = [
		"pom.xml",
		"settings.gradle.kts",
		"build.gradle.kts",
		"gradle.properties",
		"gradle/libs.versions.toml",
		"services/pom.xml",
	]
	const modulePaths = [
		"services/orders/pom.xml",
		"services/orders/build.gradle.kts",
		"services/orders/gradle.lockfile",
		"services/orders/src/main/java/com/acme/Order.java",
	]
	const otherPaths = ["gradle.lockfile", "billing/pom.xml", "billing/src/main/java/com/acme/Bill.java"]
	const treeEntries = toTreeEntries([...inheritedPaths, ...modulePaths, ...otherPaths])
	const pickedSelection = toInspectableFiles({
		inspectionKind: "upgrades",
		modulePaths: ["services"],
		memberPaths: [],
		treeEntries,
	})
	expect(pickedSelection.files.map((selectedFile) => selectedFile.path).sort()).toEqual(
		[...inheritedPaths, ...modulePaths].sort(),
	)

	// the pinned read finds the same files outside a snapshot that holds the module alone, and the root project's lock
	const ownBuildFilePaths = modulePaths.slice(0, 2)
	expect(findRootManifestPaths(modulePaths, treeEntries).sort()).toEqual(
		[...inheritedPaths, ...ownBuildFilePaths].sort(),
	)
	const snapshotFiles = new Map(modulePaths.map((path) => [path, ""]))
	const packageMetadata = selectPackageMetadata(treeEntries, snapshotFiles, inheritedPaths)
	expect(packageMetadata.paths.sort()).toEqual([...inheritedPaths, "gradle.lockfile"].sort())
	expect(packageMetadata.packageMetadataGaps).toEqual([])
	expect(hasSupportedWorkspace(modulePaths, inheritedPaths, treeEntries)).toBe(true)

	// a workspace member keeps them too, where an npm member keeps its own manifest alone
	const memberSelection = toInspectableFiles({
		inspectionKind: "upgrades",
		modulePaths: ["services/orders"],
		memberPaths: ["services/orders", "web"],
		treeEntries,
	})
	expect(memberSelection.files.map((selectedFile) => selectedFile.path).sort()).toEqual(
		[...inheritedPaths, ...modulePaths].sort(),
	)
})

for (const inspectionKind of inspectionKinds) {
	test(`${inspectionKind} leaves the Gradle lock out of ordinary source`, () => {
		// Tech Stack alone admits the lock, as dependency metadata
		const buildPaths = ["build.gradle.kts", "gradle.properties", "gradle/libs.versions.toml", "settings.gradle.kts"]
		const treeEntries = toTreeEntries([...buildPaths, "gradle.lockfile", "src/main/kotlin/com/acme/App.kt"])
		const expectedPaths = [...buildPaths, "src/main/kotlin/com/acme/App.kt"]
		expect(toSelectedPaths(inspectionKind, treeEntries)).toEqual(
			(inspectionKind === "upgrades" ? [...expectedPaths, "gradle.lockfile"] : expectedPaths).sort(),
		)
		expect(buildPaths.every(isJvmBuildFile) && isJvmBuildFile("gradle.lockfile")).toBe(true)
	})
}

test("Tech Stack reads the Gradle lock, properties and catalog as metadata within the metadata size limit", () => {
	// read a large lock beside a selected build script, and leave out one beside no build script
	const snapshotFiles = new Map([
		["app/build.gradle.kts", ""],
		["app/src/main/kotlin/com/acme/App.kt", ""],
	])
	const treeEntries = [
		{ path: "app/gradle.lockfile", size: 500_000 },
		{ path: "app/gradle.properties", size: 300_000 },
		{ path: "app/gradle/libs.versions.toml", size: 250_000 },
		{ path: "tools/gradle.lockfile", size: 500_000 },
		{ path: "tools/gradle/libs.versions.toml", size: 10 },
	]
	const packageMetadata = selectPackageMetadata(treeEntries, snapshotFiles, [])
	expect(packageMetadata.paths).toEqual([
		"app/gradle.lockfile",
		"app/gradle.properties",
		"app/gradle/libs.versions.toml",
	])
	expect(packageMetadata.packageMetadataGaps).toEqual([])

	// report a lock at the metadata size limit as a gap
	const oversizedMetadata = selectPackageMetadata([{ path: "app/gradle.lockfile", size: 2_000_000 }], snapshotFiles, [])
	expect(oversizedMetadata.paths).toEqual([])
	expect(oversizedMetadata.packageMetadataGaps).toEqual([
		{ filePath: "app/gradle.lockfile", packageCoverageReason: "The file exceeds the metadata size limit." },
	])
})
