// check what each Inspection kind's model prompts read of a snapshot's files
import { describe, expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import {
	NEXUS_PLACEHOLDER,
	PRIVATE_REPOSITORY,
	PUBLIC_REPOSITORY,
	readTestModelFiles,
	toPathPlaceholder,
} from "./packageRepositoryTestFixtures"
import { ADDRESS_MASK } from "./packageServerAddress"
import { readServerNames, redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { findSecretValues, toRedactedSecret } from "./secretValues"

// a private server's address and the same address as a model reads it
const PRIVATE_ADDRESS = "https://nexus.acme.example/repository/releases"
const PLACEHOLDER_ADDRESS = `https://${NEXUS_PLACEHOLDER}/${toPathPlaceholder("repository/releases")}`

// return one package file of each kind that names the given address. a properties file escapes its colons
const toPackageFiles = (serverAddress: string): Map<string, string> => {
	const escapedAddress = serverAddress.replaceAll(":", "\\:")
	return new Map([
		["package.json", `{\n  "name": "@acme/orders",\n  "dependencies": { "kit": "${serverAddress}" }\n}`],
		["yarn.lock", `kit@^1.0.0:\n  version "1.2.0"\n  resolved "${serverAddress}"`],
		[".yarnrc.yml", `npmRegistryServer: "${serverAddress}"\nnodeLinker: node-modules`],
		["bunfig.toml", `[install]\nregistry = "${serverAddress}"\nexact = true`],
		["requirements.txt", `--extra-index-url ${serverAddress}\nrequests==2.31.0`],
		["pyproject.toml", `[[tool.uv.index]]\nurl = "${serverAddress}"\nname = "acme"`],
		["Pipfile", `[[source]]\nurl = '${serverAddress}'\nname = 'acme'`],
		["Cargo.toml", `[dependencies]\nkit = { version = "1", registry-index = "${serverAddress}" }\nserde = "1"`],
		["crates/parcel/.cargo/config.toml", `[registries.acme]\nindex = "sparse+${serverAddress}"\nprotocol = "sparse"`],
		[
			"pom.xml",
			[
				'<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
				'  xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">',
				`  <repositories><repository><url>${serverAddress}</url></repository></repositories>`,
				"</project>",
			].join("\n"),
		],
		[".mvn/settings.xml", `<settings>\n  <mirrors><mirror><url>${serverAddress}</url></mirror></mirrors>\n</settings>`],
		["build.gradle", `repositories {\n  maven { url '${serverAddress}' }\n}`],
		["app/build.gradle.kts", `repositories {\n  maven(url = "${serverAddress}")\n}`],
		["settings.gradle.kts", `dependencyResolutionManagement {\n  repositories { maven("${serverAddress}") }\n}`],
		["gradle.properties", `releasesAddress=${escapedAddress}\r\norg.gradle.caching=true\r\n`],
		[".mvn/wrapper/maven-wrapper.properties", `wrapperVersion=3.3.2\ndistributionUrl=${serverAddress}`],
		["gradle/libs.versions.toml", `# ${serverAddress}\n[versions]\nkotlin = "2.1.0"`],
		["NuGet.Config", `<configuration>\n  <packageSources><add key="acme" value="${serverAddress}" /></packageSources>`],
		["Directory.Build.props", `<Project>\n  <RestoreSources>${serverAddress}</RestoreSources>\n</Project>`],
		["src/Orders/Orders.csproj", `<Project>\n  <RepositoryUrl>${serverAddress}</RepositoryUrl>\n</Project>`],
	])
}

test("a bare code identifier cannot mask its uses throughout the selection", () => {
	// Keep the same syntax in a settings file protected.
	const snapshotFiles = new Map([
		["auth.py", "password = hash_value"],
		["other.py", "print(hash_value)"],
		[".env", "password=barevalue"],
	])
	const redactedFiles = readTestModelFiles("security", snapshotFiles)
	expect(redactedFiles.get("other.py")).toBe("print(hash_value)")
	expect(redactedFiles.get(".env")).not.toContain("barevalue")
})

test("a password that is a word is masked only in the file that sets it, and any other password in every file", () => {
	const snapshotFiles = new Map([
		["db/seeds.rb", 'Reader.create!(name: "library", password: "library")\nlibrary_card.save!'],
		["app/models/loan.rb", 'belongs_to :library, class_name: "library"'],
		["test/login_test.rb", 'sign_in(password: "Tr0ub4dor")'],
		["bin/login", "sign_in Tr0ub4dor"],
		["spec/factories/readers.rb", 'factory(:reader) { password { "password123" } }'],
	])
	expect(Object.fromEntries(readTestModelFiles("security", snapshotFiles))).toEqual({
		"db/seeds.rb": 'Reader.create!(name: "••••", password: "••••")\nlibrary_card.save!',
		"app/models/loan.rb": 'belongs_to :library, class_name: "library"',
		"test/login_test.rb": 'sign_in(password: "••••")',
		"bin/login": "sign_in ••••",
		"spec/factories/readers.rb": 'factory(:reader) { password { "••••" } }',
	})
})

test("unquoted source types and environment references stay visible across the selection", () => {
	const sourceFiles = new Map([
		["contracts.ts", "  accessToken: Promise<AuthenticationResult>\n  apiKey: process.env.OPENAI_API_KEY!"],
		["use.ts", "function complete(): Promise<AuthenticationResult> { return finish() }"],
		["usage.md", "  password: string"],
		["entry.astro", "  password: string"],
		["input.vue", "  password: string"],
		["doc.mdx", "  password: string"],
	])
	expect(readTestModelFiles("security", sourceFiles)).toEqual(sourceFiles)
	// A setting or a quoted literal still needs masking.
	expect(findSecretValues("password: string", "settings.yml")).toEqual(["string"])
	expect(findSecretValues('password: "string"', "entry.ts")).toEqual(["string"])
})

describe.each(inspectionKinds)("a %s read", (inspectionKind) => {
	test("shows a private server as a placeholder in each package file, and keeps each line", () => {
		const packageFiles = toPackageFiles(PRIVATE_ADDRESS)
		expect(readTestModelFiles(inspectionKind, packageFiles)).toEqual(toPackageFiles(PLACEHOLDER_ADDRESS))
		expect(packageFiles).toEqual(toPackageFiles(PRIVATE_ADDRESS))

		// a public registry stays
		const publicFiles = toPackageFiles("https://repo.maven.apache.org/maven2/")
		expect(readTestModelFiles(inspectionKind, publicFiles)).toEqual(publicFiles)
	})

	test("keeps each address of a public repository, and hides a credential for both", () => {
		const packageFiles = toPackageFiles(PRIVATE_ADDRESS)
		expect(readTestModelFiles(inspectionKind, packageFiles, PUBLIC_REPOSITORY)).toEqual(packageFiles)

		// hide the user name and the password alone
		const credentialFiles = toPackageFiles("https://deploy:kettle@nexus.acme.example/repository/releases")
		const toHiddenFiles = (serverAddress: string): Map<string, string> =>
			toPackageFiles(serverAddress.replace("https://", "https://[hidden]@"))
		expect(readTestModelFiles(inspectionKind, credentialFiles)).toEqual(toHiddenFiles(PLACEHOLDER_ADDRESS))
		expect(readTestModelFiles(inspectionKind, credentialFiles, PUBLIC_REPOSITORY)).toEqual(
			toHiddenFiles(PRIVATE_ADDRESS),
		)
	})

	test("leaves the same address in code, in a workflow and in a document as written", () => {
		const nonPackagePaths = [
			"docs/registries.md",
			"config.toml",
			"src/Registries.java",
			".github/workflows/ci.yml",
			"go.mod",
		]
		const snapshotFiles = new Map(
			nonPackagePaths.map((nonPackagePath) => [nonPackagePath, `source: ${PRIVATE_ADDRESS}`]),
		)
		expect(readTestModelFiles(inspectionKind, snapshotFiles)).toEqual(snapshotFiles)
	})

	test("masks a registry's token in a .cargo folder, and keeps a crate that has the name token", () => {
		// a registry token joined at run time so no token-shaped literal is in the source, and a short one
		const registryToken = ["Zt8mQ2vL9xR4", "cW7kP3nB6yHf"].join("")
		const toTokenSettings = (longToken: string, shortToken: string): string =>
			[
				`token = "${longToken}"`,
				`registry = { token = '${shortToken}' }`,
				`registries.acme.secret-key = """${longToken}"""`,
				// an escape in a quoted name spells token, and an environment variable's name ends in it
				`"\\u0074oken" = "${shortToken}"`,
				`CARGO_REGISTRY_TOKEN = "${longToken}"`,
				// a table of an env setting holds the token under value, lines after the setting's name
				`CARGO_REGISTRIES_ACME_TOKEN = { force = true, value = "${longToken}" }`,
				"[env.CARGO_REGISTRIES_PARCEL_TOKEN] # listed in [registries]",
				`value = '${shortToken}'`,
				'token-count = "2"',
			].join("\n")
		const maskedText = toTokenSettings(toRedactedSecret(registryToken), toRedactedSecret("kettle"))

		// mask both of Cargo's settings files, and no version in a manifest
		const manifestText = '[dependencies]\ntoken = "1.0.0-rc1"'
		const modelFiles = readTestModelFiles(
			inspectionKind,
			new Map([
				[".cargo/config.toml", toTokenSettings(registryToken, "kettle")],
				["crates/parcel/.cargo/credentials.toml", toTokenSettings(registryToken, "kettle")],
				["Cargo.toml", manifestText],
			]),
		)
		expect([...modelFiles.values()]).toEqual([maskedText, maskedText, manifestText])
	})

	test("masks the credentials of Maven settings and Gradle files, however short, and keeps a reference", () => {
		// the elements of a Maven settings file, a header with a token, and the forms of a properties file and a script
		const toCredentialFiles = (shortCredential: string, longCredential: string): Map<string, string> =>
			new Map([
				[
					"ci/release-settings.xml",
					[
						"<settings>",
						`  <server><id>acme</id><username>deploy</username><password>${shortCredential}</password></server>`,
						`  <server><id>acme-ci</id><password>\${env.NEXUS_PASSWORD}</password></server>`,
						`  <property><name>Private-Token</name><value>${shortCredential}</value></property>`,
						"  <property><name>env</name><value>release</value></property>",
						"</settings>",
					].join("\n"),
				],
				[
					"gradle.properties",
					[
						`nexusPassword=${shortCredential}`,
						`systemProp.https.proxyPassword : ${shortCredential}`,
						`signing.password ${shortCredential}`,
						`githubToken=${longCredential}`,
						"signing.keyId=24875D73",
						"org.gradle.parallel=true",
					].join("\n"),
				],
				["build.gradle", `credentials {\n  username 'deploy'\n  password '${longCredential}'\n}`],
				["gradle/libs.versions.toml", '[versions]\ntoken = "1.0.0-rc1"'],
			])
		const credentialFiles = toCredentialFiles("kettle", "Tr0ub4dor-and-3")
		const maskedFiles = toCredentialFiles(toRedactedSecret("kettle"), toRedactedSecret("Tr0ub4dor-and-3"))
		expect(readTestModelFiles(inspectionKind, credentialFiles)).toEqual(maskedFiles)
	})

	test("of one file hides a host whose address is only in another file of the snapshot", () => {
		// the settings file is not in the step's selection
		const selectionFiles = new Map([["gradle.properties", "label=nexus.acme.example"]])
		const snapshotFiles = new Map([
			["settings.xml", `<settings><url>${PRIVATE_ADDRESS}</url></settings>`],
			...selectionFiles,
		])
		const modelFiles = redactInspectionModelFiles({
			inspectionKind,
			selectionFiles,
			snapshotFiles,
			repository: PRIVATE_REPOSITORY,
		})
		expect([...modelFiles]).toEqual([["gradle.properties", `label=${NEXUS_PLACEHOLDER}`]])
	})
})

test("a Quality or Tech Stack read with nothing to change returns the same files", () => {
	// a Cargo file with a crates.io address alone
	const snapshotFiles = new Map([
		["Cargo.lock", 'source = "registry+https://github.com/rust-lang/crates.io-index"'],
		["src/main.rs", "fn main() {}"],
	])
	expect(readTestModelFiles("quality", snapshotFiles)).toBe(snapshotFiles)
	expect(readTestModelFiles("upgrades", snapshotFiles)).toBe(snapshotFiles)
})

test("a Security or Performance read shares one view for each repository and visibility", () => {
	for (const inspectionKind of ["security", "performance"] as const) {
		// read the same snapshot for a private repository, for a public one and for another private one
		const snapshotFiles = toPackageFiles(PRIVATE_ADDRESS)
		const otherRepository = { ...PRIVATE_REPOSITORY, githubRepositoryId: 2 }
		const privateFiles = readTestModelFiles(inspectionKind, snapshotFiles)
		const publicFiles = readTestModelFiles(inspectionKind, snapshotFiles, PUBLIC_REPOSITORY)
		const otherRepositoryFiles = readTestModelFiles(inspectionKind, snapshotFiles, otherRepository)
		expect(privateFiles).toEqual(toPackageFiles(PLACEHOLDER_ADDRESS))
		expect(publicFiles).toEqual(snapshotFiles)
		expect(otherRepositoryFiles.get("package.json")).not.toBe(privateFiles.get("package.json"))

		// check that a later prompt gets the view of its own repository
		expect(readTestModelFiles(inspectionKind, snapshotFiles)).toBe(privateFiles)
		expect(readTestModelFiles(inspectionKind, snapshotFiles, PUBLIC_REPOSITORY)).toBe(publicFiles)
		expect(readTestModelFiles(inspectionKind, snapshotFiles, otherRepository)).toBe(otherRepositoryFiles)
	}
})

test("the real name of each placeholder is known for a private repository, and a public one has none", () => {
	const snapshotFiles = toPackageFiles("https://deploy:kettle@nexus.acme.example/repository/releases")
	expect([...readServerNames(snapshotFiles, PRIVATE_REPOSITORY)]).toEqual([
		[NEXUS_PLACEHOLDER, "nexus.acme.example"],
		[toPathPlaceholder("repository/releases"), "repository/releases"],
	])
	expect(readServerNames(snapshotFiles, PUBLIC_REPOSITORY).size).toBe(0)
})

test("a continued Gradle property is read as one address", () => {
	// split a credential across a continued line, and keep the next property's line
	const propertiesText =
		"releasesAddress=https://deploy:\\\n    kettle@nexus.acme.example/releases\norg.gradle.caching=true"
	const modelFiles = readTestModelFiles("quality", new Map([["gradle.properties", propertiesText]]))
	expect(modelFiles.get("gradle.properties")).toBe(`${ADDRESS_MASK}\n${ADDRESS_MASK}\norg.gradle.caching=true`)
})

test("a token with no closing quote is masked to the end of its line in under a second", () => {
	// a token of 44 backslashes with no closing quote
	const settingsText = `token = "${"\\".repeat(44)}\nprotocol = "sparse"`
	const startedAt = performance.now()
	const modelFiles = readTestModelFiles("quality", new Map([[".cargo/config.toml", settingsText]]))
	expect(performance.now() - startedAt).toBeLessThan(1000)
	expect(modelFiles.get(".cargo/config.toml")).toBe(
		`token = "${toRedactedSecret("\\".repeat(44))}\nprotocol = "sparse"`,
	)
})

test.each([
	["gradle.properties", "signing.".repeat(25_000)],
	["gradle.properties", `nexusPassword${" ".repeat(200_000)}`],
	["settings.xml", `<settings>${"<name>token".repeat(18_000)}`],
	["settings.xml", `<settings><name>${"token".repeat(40_000)}`],
	["settings.xml", `<settings><password>${" ".repeat(200_000)}`],
])(
	"masks a hostile %s in linear time",
	(filePath, craftedText) => {
		// 200 KB of each crafted run, which a nested search would read in quadratic time
		const startedAt = performance.now()
		readTestModelFiles("quality", new Map([[filePath, craftedText]]))
		expect(performance.now() - startedAt).toBeLessThan(500)
	},
	// try a slow read again, because a nested search is slow each time and a busy machine is not
	{ retry: 2 },
)

test("redact credentials and queries across requirements continuations without moving the next declaration", () => {
	// split the scheme, the password and a query across CRLF and LF boundaries
	const source =
		"ht\\\r\n  tps://name:secret\\\n   value@local.invalid/simple\nhttps://local.invalid/simple\\\n?token=hidden\n--extra-index-url\\\nhttps://account\\\n@local.invalid/simple\nrequests==2.31.0"
	const files = new Map([["requirements.txt", source]])
	for (const kind of ["quality", "security", "upgrades", "performance"] as const) {
		const masked = readTestModelFiles(kind, files).get("requirements.txt")
		// preserve the pinned original and the physical source coordinates
		expect(masked).not.toMatch(/name|secret|value|local\.invalid|hidden|account/)
		expect(masked?.match(/\r?\n/g)).toEqual(source.match(/\r?\n/g))
		expect(masked?.split("\n")[8]).toBe("requests==2.31.0")
		expect(files.get("requirements.txt")).toBe(source)
	}
})
