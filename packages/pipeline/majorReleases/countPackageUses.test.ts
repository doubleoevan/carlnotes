import { afterEach, beforeEach, expect, test } from "bun:test"
import type { SkillRegistry } from "@carlnotes/contracts/packageSkills"
import { countPackageUses, REPOSITORIES_PER_PAGE } from "./countPackageUses"
import { type GitHubRequestStub, stubGitHubRequests } from "./githubRequestTestFixtures"
import { REGISTRY_MANIFESTS } from "./registryManifests"

// the manifests of one repository, by their paths
type StubRepositoryManifests = Record<string, string>

// no test sends a request or waits
let gitHubRequestStub: GitHubRequestStub
beforeEach(() => {
	gitHubRequestStub = stubGitHubRequests()
})
afterEach(() => gitHubRequestStub.restoreGitHubRequests())

// stub the search of each language. the test's repositories come first, then repositories without a manifest
function stubStarredRepositories({
	packageRegistry,
	starredRepositories,
	repositoryCount = Number.POSITIVE_INFINITY,
}: {
	packageRegistry: SkillRegistry
	starredRepositories: StubRepositoryManifests[]
	repositoryCount?: number
}): void {
	const manifestPaths = Object.keys(REGISTRY_MANIFESTS[packageRegistry].listDependenciesByPath)
	gitHubRequestStub.fetchSpy.mockImplementation(async (_url, requestInit) => {
		const { variables: queryVariables } = JSON.parse(String(requestInit?.body))
		const pageStart = Number(queryVariables.pageStart ?? 0)
		const repositoryNodes = Array.from(
			{ length: Math.min(REPOSITORIES_PER_PAGE, repositoryCount - pageStart) },
			(_, i) => {
				// GitHub returns null for a file that the repository doesn't have
				const stubRepository = starredRepositories[pageStart + i] ?? {}
				const manifestFields = manifestPaths.map((manifestPath, manifestIndex) => {
					const manifestText = stubRepository[manifestPath]
					return [`manifest${manifestIndex}`, manifestText === undefined ? null : { text: manifestText }]
				})
				return { nameWithOwner: `${queryVariables.searchText}/${pageStart + i}`, ...Object.fromEntries(manifestFields) }
			},
		)

		// the next page starts after the last repository of this page
		const pageEnd = pageStart + REPOSITORIES_PER_PAGE
		const pageInfo = { hasNextPage: pageEnd < repositoryCount, endCursor: String(pageEnd) }
		return Response.json({ data: { search: { pageInfo, nodes: repositoryNodes } } })
	})
}

const packageJson = `{
	"name": "vite-monorepo",
	"dependencies": { "react": "^19.2.0" },
	"devDependencies": { "typescript": "~7.0.2", "@types/node": "^26.0.0", "eslint": "^10.0.0" },
	"peerDependencies": { "eslint": ">=9" },
	"optionalDependencies": { "fsevents": "^2.3.3" },
	"overrides": { "semver": "7.7.3" },
	"packageManager": "pnpm@11.0.0"
}`
const pyprojectToml = `[project]
name = "langchain"
dependencies = ["pydantic>=2.7.4,<3.0.0", "PyYAML", "httpx[http2] ; python_version >= '3.10'", "tool @ https://example.com/tool.whl"]
[project.optional-dependencies]
openai = ["openai>=3"]
[dependency-groups]
test = ["pytest>=8", { include-group = "lint" }]
[tool.poetry.dependencies]
python = "^3.11"
huggingface_hub = "2.0.0"
[tool.poetry.group.dev.dependencies]
ruff = "^0.17"`
const requirementsTxt = `# the runtime
numpy>=2.0
requests[socks]==2.32.4  # pinned
attrs (>=25.3)
-r requirements-dev.txt
--index-url https://pypi.org/simple
git+https://github.com/huggingface/transformers.git
torch ; sys_platform != "darwin"
tests_require = nose`
const goMod = `module github.com/prometheus/prometheus

go 1.25.0

require (
	github.com/stretchr/testify v1.11.1
	github.com/redis/go-redis/v9 v9.17.0
	golang.org/x/sync v0.18.0 // indirect
	k8s.io/client-go v0.34.2
)
require gopkg.in/yaml.v3 v3.0.1
replace github.com/old/module => ../module`
const cargoToml = `[package]
name = "tauri"
[dependencies]
serde = { version = "1", features = ["derive"] }
tauri-utils = { version = "2.8.0", path = "../tauri-utils" }
json = { package = "serde_json", version = "1" }
[workspace.dependencies]
tokio = "1"
[target.'cfg(windows)'.dependencies]
windows = "0.62"
[build-dependencies]
cc = "1"`
const pomXml = `<project>
	<groupId>io.example</groupId>
	<artifactId>server</artifactId>
	<dependencies>
		<dependency>
			<groupId>org.slf4j</groupId>
			<artifactId>slf4j-api</artifactId>
			<exclusions>
				<exclusion><groupId>commons-logging</groupId><artifactId>commons-logging</artifactId></exclusion>
			</exclusions>
		</dependency>
		<dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version></dependency>
		<dependency><groupId>\${project.groupId}</groupId><artifactId>common</artifactId></dependency>
	</dependencies>
</project>`
const buildGradle = `dependencies {
	implementation "com.squareup.okhttp3:okhttp:5.3.0"
	implementation("io.ktor:ktor-client-core")
	implementation group: 'com.google.guava', name: 'guava', version: '33.5.0-jre'
	testImplementation "junit:junit:$junitVersion"
	implementation "androidx.core:core-ktx:1.17.0"
}
tasks.withType(JavaCompile) { options.compilerArgs += ["-Xlint:unchecked", "HH:mm:ss"] }`
const versionCatalog = `[libraries]
coroutines = { module = "org.jetbrains.kotlinx:kotlinx-coroutines-core", version = "1.11.0" }
gson = { group = "com.google.code.gson", name = "gson", version.ref = "gson" }
commons-io = "commons-io:commons-io:2.21.0"
material = { module = "com.google.android.material:material", version = "1.14.0" }`
const packageSwift = `let package = Package(name: "Harbor", dependencies: [
	.package(url: "https://github.com/Apple/swift-argument-parser.git", from: "1.6.0"),
	.package(url: "https://github.com/swiftlang/swift-syntax", from: "604.0.0"),
	.package(url: "https://github.com/acme-internal/unlisted-package", from: "1.0.0"),
	.package(path: "../Local"),
])`
const packagesProps = `<Project>
	<ItemGroup>
		<PackageVersion Include="Newtonsoft.Json" Version="13.0.4" />
		<PackageVersion Update='xunit' Version="4.0.0" />
		<PackageReference Version="6.0.0" Include = "Moq"><Include>none</Include></PackageReference>
		<GlobalPackageReference Include="Nerdbank.GitVersioning" Version="3.9.50" />
	</ItemGroup>
</Project>`

test.each<[SkillRegistry, StubRepositoryManifests, string[]]>([
	["npm", { "package.json": packageJson }, ["@types/node", "eslint", "fsevents", "react", "typescript"]],
	[
		"pypi",
		{ "pyproject.toml": pyprojectToml, "requirements.txt": requirementsTxt },
		[
			"attrs",
			"httpx",
			"huggingface-hub",
			"numpy",
			"openai",
			"pydantic",
			"pytest",
			"pyyaml",
			"requests",
			"ruff",
			"torch",
		],
	],
	[
		"go",
		{ "go.mod": goMod },
		["github.com/redis/go-redis/v9", "github.com/stretchr/testify", "gopkg.in/yaml.v3", "k8s.io/client-go"],
	],
	["cargo", { "Cargo.toml": cargoToml }, ["cc", "serde", "serde_json", "tokio", "windows"]],
	[
		"maven",
		{ "pom.xml": pomXml, "build.gradle.kts": buildGradle, "gradle/libs.versions.toml": versionCatalog },
		[
			"com.google.code.gson:gson",
			"com.google.guava:guava",
			"com.squareup.okhttp3:okhttp",
			"commons-io:commons-io",
			"io.ktor:ktor-client-core",
			"junit:junit",
			"org.jetbrains.kotlinx:kotlinx-coroutines-core",
			"org.slf4j:slf4j-api",
		],
	],
	[
		"nuget",
		{ "src/Directory.Packages.props": packagesProps },
		["moq", "nerdbank.gitversioning", "newtonsoft.json", "xunit"],
	],
	[
		"composer",
		{
			"composer.json": `{"require":{"php":"^8.4","ext-json":"*","Guzzlehttp/guzzle":"^8"},"require-dev":{"phpunit/phpunit":"^13"}}`,
		},
		["guzzlehttp/guzzle", "phpunit/phpunit"],
	],
	[
		"rubygems",
		{
			Gemfile: `source "https://rubygems.org"\ngem "rails", "~> 8.1"\n  gem 'simplecov', require: false\n# gem "old"\ngemspec`,
		},
		["rails", "simplecov"],
	],
	[
		"swift",
		{ "Package.swift": packageSwift },
		["github.com/apple/swift-argument-parser", "github.com/swiftlang/swift-syntax"],
	],
])("the manifests of %s name their packages", async (packageRegistry, stubRepository, packageNames) => {
	stubStarredRepositories({ packageRegistry, starredRepositories: [stubRepository] })
	const packageUses = await countPackageUses(packageRegistry)
	const languageCount = Object.keys(REGISTRY_MANIFESTS[packageRegistry].repositoryCountByLanguage).length
	const packageKeyPrefix = packageRegistry === "npm" ? "" : `${packageRegistry}:`
	expect(packageUses.map(({ packageKey }) => packageKey).sort()).toEqual(
		packageNames.map((packageName) => packageKeyPrefix + packageName),
	)

	// a repository counts once for a package that it names twice. the stub returns the repository for each language
	expect(new Set(packageUses.map(({ repositoryCount }) => repositoryCount))).toEqual(new Set([languageCount]))
	expect(new Set(packageUses.map(({ registryPlace }) => registryPlace))).toEqual(new Set([1]))
})

test("the package that most repositories name comes first", async () => {
	const toGemfileRepository = (...gemNames: string[]): StubRepositoryManifests => ({
		Gemfile: gemNames.map((gemName) => `gem "${gemName}"`).join("\n"),
	})
	stubStarredRepositories({
		packageRegistry: "rubygems",
		starredRepositories: [
			...Array.from({ length: 3 }, () => toGemfileRepository("rake", "rubocop", "json")),
			...Array.from({ length: 60 }, () => toGemfileRepository("rake")),
			toGemfileRepository("rspec"),
		],
	})
	expect(await countPackageUses("rubygems")).toEqual([
		{ packageKey: "rubygems:rake", packageName: "rake", repositoryCount: 63, registryPlace: 1 },
		{ packageKey: "rubygems:json", packageName: "json", repositoryCount: 3, registryPlace: 2 },
		{ packageKey: "rubygems:rubocop", packageName: "rubocop", repositoryCount: 3, registryPlace: 2 },
		{ packageKey: "rubygems:rspec", packageName: "rspec", repositoryCount: 1, registryPlace: 4 },
	])
})

test("the spellings and major versions of one package count together under the most common name", async () => {
	const toPropsRepository = (packageName: string): StubRepositoryManifests => ({
		"Directory.Packages.props": `<PackageVersion Include="${packageName}" Version="1.0.0" />`,
	})
	stubStarredRepositories({
		packageRegistry: "nuget",
		starredRepositories: [
			toPropsRepository("NSubstitute"),
			toPropsRepository("nsubstitute"),
			toPropsRepository("NSubstitute"),
		],
	})
	expect(await countPackageUses("nuget")).toEqual([
		{ packageKey: "nuget:nsubstitute", packageName: "NSubstitute", repositoryCount: 3, registryPlace: 1 },
	])

	// a Go module has another path for each major version
	const toGoModRepository = (moduleRequirement: string): StubRepositoryManifests => ({
		"go.mod": `require ${moduleRequirement}`,
	})
	stubStarredRepositories({
		packageRegistry: "go",
		starredRepositories: [
			toGoModRepository("github.com/redis/go-redis/v8 v8.11.5"),
			toGoModRepository("github.com/redis/go-redis/v9 v9.17.0"),
			toGoModRepository("github.com/redis/go-redis/v9 v9.16.0"),
		],
	})
	expect(await countPackageUses("go")).toEqual([
		{
			packageKey: "go:github.com/redis/go-redis/v9",
			packageName: "github.com/redis/go-redis/v9",
			repositoryCount: 3,
			registryPlace: 1,
		},
	])
})

test("a broken, huge or hostile manifest names no package and doesn't stop the count", async () => {
	const deepToml = `a = ${"[".repeat(200_000)}`
	const manyKeysToml = Array.from({ length: 40_000 }, (_, i) => `key${i} = 1`).join("\n")
	const hostileManifests: [SkillRegistry, string, string[]][] = [
		[
			"npm",
			"package.json",
			["{", "null", "[1]", `{"dependencies":["react"]}`, `{"dependencies":{"../../etc":"1","a b":"1"}}`],
		],
		["npm", "package.json", [`{"dependencies":{"react":"${"9".repeat(500_000)}"}}`]],
		["composer", "composer.json", ["", `{"require":"guzzlehttp/guzzle"}`, `{"require":{"../secret":"*"}}`]],
		["pypi", "pyproject.toml", ["[project", deepToml, manyKeysToml, `[project]\ndependencies = [["pytest"], 1]`]],
		["pypi", "requirements.txt", [`${"a".repeat(400_000)}!`, `a${" ".repeat(400_000)}!`, "..", "name = value"]],
		["cargo", "Cargo.toml", ["[dependencies", deepToml, `dependencies = 1`, `[dependencies]\n"../a" = "1"`]],
		["go", "go.mod", [`${"a.".repeat(200_000)} v1`, "retract v1.0.0", "module example.com/a", "require ../a v1.0.0"]],
		["maven", "pom.xml", [`<groupId>${" ".repeat(400_000)}`, "<groupId>a b</groupId><artifactId>c</artifactId>"]],
		["maven", "build.gradle", [`"${"a.".repeat(200_000)}`, `"${"a".repeat(400_000)}:`, `group${" ".repeat(400_000)}`]],
		["maven", "gradle/libs.versions.toml", ["[libraries", deepToml, `[libraries]\na = 1\nb = { module = 1 }`]],
		[
			"nuget",
			"Directory.Packages.props",
			[`<PackageVersion${" ".repeat(400_000)}`, `<PackageVersion Include="$(Name)" />`],
		],
		["rubygems", "Gemfile", [`${" ".repeat(400_000)}gem`, `gem "#{name}"`, `gem "../a"`]],
		["swift", "Package.swift", [`url: "https://github.com/${"a".repeat(400_000)}`, `url: "https://evil.example/a/b"`]],
	]
	for (const [packageRegistry, manifestPath, manifestTexts] of hostileManifests) {
		stubStarredRepositories({
			packageRegistry,
			starredRepositories: manifestTexts.map((manifestText) => ({ [manifestPath]: manifestText })),
		})
		const startedAtMs = performance.now()
		expect(await countPackageUses(packageRegistry)).toEqual([])
		expect(performance.now() - startedAtMs).toBeLessThan(5_000)
	}
})

test("a registry with a failed page or a short list has no count", async () => {
	stubStarredRepositories({ packageRegistry: "rubygems", starredRepositories: [], repositoryCount: 300 })
	await expect(countPackageUses("rubygems")).rejects.toThrow("GitHub returned 300 of 400 Ruby repositories")

	// each page is tried three times
	gitHubRequestStub.fetchSpy.mockClear()
	gitHubRequestStub.fetchSpy.mockImplementation(async () => new Response("Bad gateway", { status: 502 }))
	await expect(countPackageUses("rubygems")).rejects.toHaveProperty("status", 502)
	expect(gitHubRequestStub.fetchSpy).toHaveBeenCalledTimes(3)
})
