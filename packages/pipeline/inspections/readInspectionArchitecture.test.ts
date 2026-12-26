// the architecture read over a stubbed model: a Security read stores its texts with the secret values of the READMEs it
// read redacted, and another kind's read stores them as returned. every kind's read sends a Cargo manifest with its
// private addresses masked
import { afterEach, expect, mock, test } from "bun:test"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { PRIVATE_REPOSITORY, PUBLIC_REPOSITORY } from "./packageRepositoryTestFixtures"
import {
	buildArchitectureReadPrompt,
	EMPTY_ARCHITECTURE,
	type ReadInspectionArchitectureOptions,
	readInspectionArchitecture,
} from "./readInspectionArchitecture"

// a token the README's quick start holds, joined at run time so no token-shaped literal is in the source
const README_TOKEN = ["ghp", "Zt8mQ2vL9xR4cW7kP3nB6yHf"].join("_")

// a Cargo manifest with a git dependency on github.com and a private registry, neither with a credential
const CARGO_MANIFEST_TEXT = [
	"[dependencies]",
	'parcel-kit = { git = "https://github.com/acme/parcel-kit" }',
	'parcel-core = { version = "1", registry-index = "https://crates.acme.example/index" }',
].join("\n")

// put every spy back
afterEach(() => {
	mock.restore()
})

// the read of a repository whose README holds the token, over a model that echoes it in each text it returns
async function readArchitectureEchoingToken(
	inspectionKind: InspectionKind,
): ReturnType<typeof readInspectionArchitecture> {
	// the model's map, with the token in a role, an edge label and a risk place
	const echoedArchitecture = {
		components: [
			{ name: "Api", role: `Serves orders with ${README_TOKEN}`, filePaths: ["src/api.ts"] },
			{ name: "Store", role: "Saves orders", filePaths: ["src/store.ts"] },
		],
		edges: [{ from: "Api", to: "Store", label: `writes with ${README_TOKEN}` }],
		groups: [{ name: "Server", componentNames: ["Api", "Store"] }],
		riskPlaces: [{ path: "src/api.ts", description: `reads ${README_TOKEN} at start` }],
	}
	stubInspectModel(async (request) => {
		if (inspectionKind === "security" || inspectionKind === "performance") {
			expect(JSON.stringify(request)).not.toContain(README_TOKEN)
		}
		return toStubTextTurn(JSON.stringify(echoedArchitecture))
	})

	// the snapshot and its tree
	const snapshotFiles = new Map([
		["README.md", `Run with GITHUB_TOKEN=${README_TOKEN}`],
		["src/api.ts", "export const api = 1"],
		["src/store.ts", "export const store = 1"],
	])
	const treeEntries = [...snapshotFiles.entries()].map(([filePath, fileText]) => ({
		path: filePath,
		size: fileText.length,
	}))
	return readInspectionArchitecture({
		inspectionKind,
		treeEntries,
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		findings: [],
		riskPlaces: [],
		limitCents: 500,
	})
}

test.each(["security", "performance"] as const)(
	"%s redacts repeated values in the architecture",
	async (inspectionKind) => {
		const { architecture } = await readArchitectureEchoingToken(inspectionKind)
		expect(JSON.stringify(architecture)).not.toContain(README_TOKEN)
		expect(architecture.components[0]?.role).toBe(`Serves orders with ••••${README_TOKEN.slice(-4)}`)
		expect(architecture.edges[0]?.label).toBe(`writes with ••••${README_TOKEN.slice(-4)}`)
		expect(architecture.riskPlaces[0]?.description).toBe(`reads ••••${README_TOKEN.slice(-4)} at start`)
	},
)

test("the read sees the build files of a Gradle build that uses Kotlin", async () => {
	// the build's module list, one module's build file and a script that is no manifest
	const snapshotFiles = new Map([
		["settings.gradle.kts", 'include(":orders")'],
		["orders/build.gradle.kts", 'dependencies { implementation("com.acme:billing:1.0.0") }'],
		["gradle/publish.gradle.kts", "tasks.register(publishName)"],
	])
	const { prompt } = await buildArchitectureReadPrompt({
		inspectionKind: "quality",
		treeEntries: Array.from(snapshotFiles.keys(), (path) => ({ path, size: 40 })),
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		findings: [],
		riskPlaces: [],
	})
	expect(prompt).toContain('settings.gradle.kts:\ninclude(":orders")')
	expect(prompt).toContain('orders/build.gradle.kts:\ndependencies { implementation("com.acme:billing:1.0.0") }')
	expect(prompt).not.toContain("publishName")
})

test.each(inspectionKinds)("%s reads the composer.json of a PHP application", async (inspectionKind) => {
	const composerText = '{ "name": "acme/orders", "scripts": { "test": "pest" } }'
	const { prompt: architecturePrompt } = await buildArchitectureReadPrompt({
		inspectionKind,
		treeEntries: [
			{ path: "app/Order.php", size: 40 },
			{ path: "composer.json", size: 40 },
		],
		snapshotFiles: new Map([
			["app/Order.php", "<?php\nclass Order {}\n"],
			["composer.json", composerText],
		]),
		repository: PRIVATE_REPOSITORY,
		findings: [],
		riskPlaces: [],
	})
	expect(architecturePrompt).toContain(`composer.json:\n${composerText}`)
})

test.each(inspectionKinds)(
	"the %s read sees the solution and the projects of a .NET repository",
	async (inspectionKind) => {
		// the solution, its project, the central package versions and a settings file that names no project
		const snapshotFiles = new Map([
			["Clinic.sln", 'Project("{9A19}") = "Api", "src\\Api\\Api.csproj", "{1B2C}"'],
			["src/Api/Api.csproj", '<PackageReference Include="Dapper" />'],
			["Directory.Packages.props", '<PackageVersion Include="Dapper" Version="2.1.35" />'],
			["src/Api/appsettings.json", '{ "Region": "north" }'],
		])
		const { prompt } = await buildArchitectureReadPrompt({
			inspectionKind,
			treeEntries: Array.from(snapshotFiles.keys(), (path) => ({ path, size: 40 })),
			snapshotFiles,
			repository: PUBLIC_REPOSITORY,
			findings: [],
			riskPlaces: [],
		})
		expect(prompt).toContain('Clinic.sln:\nProject("{9A19}") = "Api"')
		expect(prompt).toContain('src/Api/Api.csproj:\n<PackageReference Include="Dapper" />')
		expect(prompt).toContain('Directory.Packages.props:\n<PackageVersion Include="Dapper" Version="2.1.35" />')
		expect(prompt).not.toContain('"Region"')
	},
)

test.each(inspectionKinds)(
	"the %s read sees the Gemfile and the Rakefile of a Rails application",
	async (inspectionKind) => {
		const snapshotFiles = new Map([
			["Gemfile", 'gem "rails", "~> 8.0"'],
			["Rakefile", "Rails.application.load_tasks"],
			["engines/fleet/fleet.gemspec", 'spec.add_dependency "faraday"'],
			["config/puma.rb", "threads 3, 3"],
		])
		const { prompt } = await buildArchitectureReadPrompt({
			inspectionKind,
			treeEntries: Array.from(snapshotFiles.keys(), (path) => ({ path, size: 40 })),
			snapshotFiles,
			repository: PUBLIC_REPOSITORY,
			findings: [],
			riskPlaces: [],
		})

		// expect the text of each manifest, and no text of a settings file
		expect(prompt).toContain('Gemfile:\ngem "rails", "~> 8.0"')
		expect(prompt).toContain("Rakefile:\nRails.application.load_tasks")
		expect(prompt).toContain('engines/fleet/fleet.gemspec:\nspec.add_dependency "faraday"')
		expect(prompt).not.toContain("threads 3, 3")
	},
)

test("another kind's read stores its texts as returned", async () => {
	const { architecture } = await readArchitectureEchoingToken("quality")
	expect(architecture.components[0]?.role).toBe(`Serves orders with ${README_TOKEN}`)
})

test.each(inspectionKinds)("%s sends a private Cargo manifest with server placeholders", async (inspectionKind) => {
	const privateRequest = await sendCargoArchitectureRequest({ inspectionKind, repository: PRIVATE_REPOSITORY })
	expect(privateRequest).toMatch(/https:\/\/github\.com\/path-[\da-f]{8}/)
	expect(privateRequest).toMatch(/private-server-[\da-f]{8}/)
	expect(privateRequest).not.toContain("acme")

	// keep each address of a public repository
	const publicRequest = await sendCargoArchitectureRequest({ inspectionKind, repository: PUBLIC_REPOSITORY })
	expect(publicRequest).toContain("https://github.com/acme/parcel-kit")
	expect(publicRequest).toContain("crates.acme.example")
})

// make the architecture read of a repository with the Cargo manifest and return the request that the model received
async function sendCargoArchitectureRequest(
	repositoryOptions: Pick<ReadInspectionArchitectureOptions, "inspectionKind" | "repository">,
): Promise<string> {
	// keep the request and return an empty map
	let architectureRequest = ""
	stubInspectModel(async (request) => {
		architectureRequest = JSON.stringify(request)
		return toStubTextTurn(JSON.stringify(EMPTY_ARCHITECTURE))
	})

	// the snapshot and its tree
	const snapshotFiles = new Map([
		["Cargo.toml", CARGO_MANIFEST_TEXT],
		["src/main.rs", "fn main() {}"],
	])
	const treeEntries = [...snapshotFiles.entries()].map(([filePath, fileText]) => ({
		path: filePath,
		size: fileText.length,
	}))
	await readInspectionArchitecture({
		...repositoryOptions,
		treeEntries,
		snapshotFiles,
		findings: [],
		riskPlaces: [],
		limitCents: 500,
	})
	return architectureRequest
}
