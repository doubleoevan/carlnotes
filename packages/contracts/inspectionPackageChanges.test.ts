import { expect, test } from "bun:test"
import {
	inspectionPackageChange,
	inspectionPathExclusion,
	isPackagePageUrl,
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

test("GitHub releases and changelog links stay distinct from the Swift package page", () => {
	const home = toPackagePageUrl("swift", "github.com/example/order-kit")
	expect(home).toBe("https://github.com/example/order-kit")
	expect(isPackagePageUrl(home)).toBeTrue()
	expect(isPackagePageUrl(home + "/#readme")).toBeTrue()
	// Keep release links in every ecosystem, including CocoaPods.
	expect(isPackagePageUrl(home + "/releases/tag/v2.0.0")).toBeFalse()
	expect(isPackagePageUrl(home + "/blob/main/CHANGELOG.md")).toBeFalse()
	expect(isPackagePageUrl(toPackagePageUrl("cocoapods", "OrderKit/Core"))).toBeTrue()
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

test("a gem links its page on RubyGems.org and names the Gemfile as its manifest", () => {
	const gemPackageChange = { ...storedPackageChange, ecosystem: "rubygems", packageName: "faraday-net_http" }
	expect(inspectionPackageChange.parse(gemPackageChange)).toMatchObject(gemPackageChange)
	expect(toPackagePageUrl("rubygems", gemPackageChange.packageName)).toBe("https://rubygems.org/gems/faraday-net_http")
	expect(toEcosystemManifestName("rubygems")).toBe("Gemfile")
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

test("a .NET path reads a namespace folder as nothing and keeps the category in a folder's name", () => {
	// drop a folder that starts with a capital letter
	expect(toSourceRootPath("src/Insurance/Coverage/Policy.cs")).toBe("src/Policy.cs")
	expect(toSourceRootPath("src/Shop.Web/Views/Vendor/List.cshtml")).toBe("src/List.cshtml")
	expect(toSourceRootPath("src/Design/Design.csproj")).toBe("src/Design.csproj")
	expect(toSourceRootPath("src/Coverage/packages.lock.json")).toBe("src/packages.lock.json")

	// keep the category that ends the name of a folder or a project, and a benchmark in any part of the name
	expect(toSourceRootPath("src/Clinic.Api/Generated/Client.cs")).toBe("src/Generated/Client.cs")
	expect(toSourceRootPath("src/Clinic.Samples/Startup.cs")).toBe("src/Samples/Startup.cs")
	expect(toSourceRootPath("src/Clinic.Benchmarks.Core/Reads.cs")).toBe("src/Benchmarks/Reads.cs")
	expect(toSourceRootPath("src/Demo.Api/Startup.cs")).toBe("src/Startup.cs")

	// keep a folder in lower case, the file name and a file of another language
	const keptPaths = [
		"build/tools.cs",
		"docs/samples/Basic.cs",
		"Vendor.cs",
		"src/Build/plan.ts",
		"src/Vendor/notes.json",
	]
	expect(keptPaths.map(toSourceRootPath)).toEqual(keptPaths)
	// read the settings that projects import from a build folder
	expect(toSourceRootPath("build/Shared.props")).toBe("Shared.props")
})

test("a Ruby path drops the namespaces below app and lib and keeps the folders in front of them", () => {
	// drop the folders of a namespace, whatever they are named
	expect(toSourceRootPath("app/models/ci/build/finish.rb")).toBe("app/models/finish.rb")
	expect(toSourceRootPath("app/views/docs/show.html.erb")).toBe("app/views/show.html.erb")
	expect(toSourceRootPath("gems/fleet/lib/fleet/target/plan.rb")).toBe("gems/fleet/lib/plan.rb")

	// keep generated code, fixtures, a copy of a gem, the folders in front of app and lib and a file of another language
	const keptPaths = [
		"app/graphql/__generated__/schema.rb",
		"lib/generated/rental_pb.rb",
		"lib/fixtures/rental.rb",
		"lib/__snapshots__/rental.rb",
		"app/models/__snapshots__/rental.rb",
		"lib/vendor/tar.rb",
		"examples/shop/app/models/rental.rb",
		"build/lib/plan.rb",
		"app/javascript/build/plan.ts",
	]
	expect(keptPaths.map(toSourceRootPath)).toEqual(keptPaths)

	// keep a stored finding below a namespace, and drop one in an example or in a copy of a gem
	expect(inspectionPathExclusion("app/models/ci/build/finish.rb")).toBeUndefined()
	expect(inspectionPathExclusion("app/models/vendor/payout.rb")).toBeUndefined()
	expect(inspectionPathExclusion("examples/shop/app/models/rental.rb")).toBe("examples")
	expect(inspectionPathExclusion("lib/vendor/tar.rb")).toBe("generated")
	expect(inspectionPathExclusion("build/lib/plan.rb")).toBe("generated")
})

test("the path filter leaves out .NET build output and generated files, and keeps namespaces named like categories", () => {
	const generatedPaths = [
		"src/Api/Resources.Designer.cs",
		"src/Desktop/Form1.designer.cs",
		"src/Api/Visit.g.cs",
		"src/Desktop/App.g.i.cs",
		"src/Api/Client.Generated.cs",
		"src/Api/Data/ClinicContextModelSnapshot.cs",
		"src/Api/Migrations/ShopModelSnapshot.cs",
		"src/Api/obj/Release/Visit.cs",
		"src/Api/bin/Release/Visit.cs",
		"src/Api/Generated/Client.cs",
	]
	expect(generatedPaths.map(inspectionPathExclusion)).toEqual(generatedPaths.map(() => "generated"))

	// leave out the folders and projects of samples, fixtures and benchmarks in any letter case
	expect(inspectionPathExclusion("Samples/Basic/Startup.cs")).toBe("examples")
	expect(inspectionPathExclusion("src/Clinic.Demo/Startup.cs")).toBe("examples")
	expect(inspectionPathExclusion("tests/Api/Fixtures/Visit.cs")).toBe("evals")
	expect(inspectionPathExclusion("src/Clinic.Benchmarks.Core/Reads.cs")).toBe("evals")
	expect(inspectionPathExclusion("build/tools.cs")).toBe("generated")

	// keep hand-written code, whatever its namespace is named
	const writtenPaths = [
		"src/Insurance/Coverage/Policy.cs",
		"src/Orders/Vendor/VendorService.cs",
		"src/Catalog/Design/Palette.cs",
		"src/Projects/Build/BuildPlan.cs",
		"src/Warehouse/Bin/Shelf.cs",
		"src/Cars/CarModelSnapshot.cs",
		"src/Data/ModelSnapshot.cs",
		"src/Api/Migrations/AddVisits.cs",
		"build/Shared.props",
		"bin/release.ts",
	]
	expect(writtenPaths.map(inspectionPathExclusion)).toEqual(writtenPaths.map(() => undefined))
	// another language keeps the folder rules in any letter case
	expect(inspectionPathExclusion("src/Coverage/report.ts")).toBe("generated")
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

test.each([".nuxt", ".output", ".svelte-kit"])("exclude generated framework output under %s", (folder) => {
	// Keep similarly named source directories at the root and in workspaces.
	for (const root of ["", "apps/web/"]) {
		expect(inspectionPathExclusion(`${root}${folder}/Page.vue`)).toBe("generated")
		expect(inspectionPathExclusion(`${root}${folder}-source/Page.vue`)).toBeUndefined()
	}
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
