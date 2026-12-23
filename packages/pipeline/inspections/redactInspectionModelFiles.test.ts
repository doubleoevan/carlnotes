// check what each Inspection kind's model prompts read of a snapshot's files
import { describe, expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { ADDRESS_MASK, maskDependencyAddresses } from "./dependencyAddresses"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { findSecretValues, toRedactedSecret } from "./secretValues"

// the Cargo files that can name an address, at the root and in a nested folder
const CARGO_ADDRESS_PATHS = [
	"Cargo.toml",
	"Cargo.lock",
	".cargo/config",
	".cargo/config.toml",
	".cargo/credentials",
	".cargo/credentials.toml",
	"crates/parcel/Cargo.toml",
	"crates/parcel/Cargo.lock",
	"crates/parcel/.cargo/config",
	"crates/parcel/.cargo/config.toml",
]

// a private registry with no user name, token or query, and the same text as a model reads it in a Cargo file
const PRIVATE_REGISTRY_TEXT = '[registries.acme]\nindex = "https://crates.acme.example/index"\nprotocol = "sparse"'
const MASKED_REGISTRY_TEXT = `[registries.acme]\nindex = "${ADDRESS_MASK}"\nprotocol = "sparse"`

// three git dependencies on github.com. the first has no credential, the second uses ssh and the third holds a token
const GIT_DEPENDENCY_TEXT = [
	"[dependencies]",
	'parcel-kit = { git = "https://github.com/acme/parcel-kit" }',
	'parcel-wire = { git = "ssh://git@github.com/acme/parcel-wire" }',
	'parcel-seal = { git = "https://parcel-bot:hidden@github.com/acme/parcel-seal" }',
].join("\n")

// the git dependencies as a model reads them for a public repository
const PUBLIC_GIT_DEPENDENCY_TEXT = [
	"[dependencies]",
	'parcel-kit = { git = "https://github.com/acme/parcel-kit" }',
	`parcel-wire = { git = "${ADDRESS_MASK}" }`,
	`parcel-seal = { git = "${ADDRESS_MASK}" }`,
].join("\n")

// the git dependencies as a model reads them for a private repository
const PRIVATE_GIT_DEPENDENCY_TEXT = [
	"[dependencies]",
	`parcel-kit = { git = "${ADDRESS_MASK}" }`,
	`parcel-wire = { git = "${ADDRESS_MASK}" }`,
	`parcel-seal = { git = "${ADDRESS_MASK}" }`,
].join("\n")

test("a bare code identifier cannot mask its uses throughout the selection", () => {
	// Keep the same syntax in a settings file protected.
	const snapshotFiles = new Map([
		["auth.py", "password = hash_value"],
		["other.py", "print(hash_value)"],
		[".env", "password=barevalue"],
	])
	const redactedFiles = redactInspectionModelFiles("security", snapshotFiles)
	expect(redactedFiles.get("other.py")).toBe("print(hash_value)")
	expect(redactedFiles.get(".env")).not.toContain("barevalue")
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
	expect(redactInspectionModelFiles("security", sourceFiles)).toEqual(sourceFiles)
	// A setting or a quoted literal still needs masking.
	expect(findSecretValues("password: string", "settings.yml")).toEqual(["string"])
	expect(findSecretValues('password: "string"', "entry.ts")).toEqual(["string"])
})

test("a Python package file's index credential is masked whole, whatever the password holds", () => {
	// an address with no quotes, and an address in each kind of quotes
	const toPackageFiles = (bareAddress: string, doubleQuoted: string, singleQuoted: string): Map<string, string> =>
		new Map([
			["requirements.txt", `--extra-index-url ${bareAddress}\nrequests==2.31.0`],
			["pyproject.toml", `url = "${doubleQuoted}"\nname = "parcel"`],
			["Pipfile", `url = '${singleQuoted}'\nname = 'parcel'`],
		])
	const packageFiles = toPackageFiles(
		"https://parcel-bot:hid'den@pypi.acme.example/simple",
		"https://parcel-bot:hid'd en@pypi.acme.example/simple",
		'https://parcel-bot:hid"den@pypi.acme.example/simple',
	)
	// mask each address for every kind and keep the text around it
	for (const inspectionKind of inspectionKinds) {
		const modelFiles = redactInspectionModelFiles(inspectionKind, packageFiles)
		expect(modelFiles).toEqual(toPackageFiles(ADDRESS_MASK, ADDRESS_MASK, ADDRESS_MASK))
	}
})

describe("Cargo files reach a model with their private addresses masked", () => {
	for (const inspectionKind of inspectionKinds) {
		test(`${inspectionKind} masks a private registry with no credential in every Cargo file and keeps each line`, () => {
			// give every Cargo file the same text
			const snapshotFiles = new Map(CARGO_ADDRESS_PATHS.map((cargoPath) => [cargoPath, PRIVATE_REGISTRY_TEXT]))
			const maskedFiles = new Map(CARGO_ADDRESS_PATHS.map((cargoPath) => [cargoPath, MASKED_REGISTRY_TEXT]))

			// mask the address whether the visibility is unknown, private or public
			for (const visibilityOptions of [undefined, { isPrivateRepository: true }, { isPrivateRepository: false }]) {
				const modelFiles = redactInspectionModelFiles(inspectionKind, snapshotFiles, snapshotFiles, visibilityOptions)
				expect(modelFiles).toEqual(maskedFiles)
			}
			expect(snapshotFiles.get("Cargo.toml")).toBe(PRIVATE_REGISTRY_TEXT)
		})

		test(`${inspectionKind} keeps the crates.io index for a public and a private repository`, () => {
			// a lockfile package whose source is the crates.io index
			const lockfileText = [
				"[[package]]",
				'name = "serde"',
				'version = "1.0.219"',
				'source = "registry+https://github.com/rust-lang/crates.io-index"',
			].join("\n")
			const snapshotFiles = new Map([["Cargo.lock", lockfileText]])
			for (const isPrivateRepository of [true, false]) {
				const modelFiles = redactInspectionModelFiles(inspectionKind, snapshotFiles, snapshotFiles, {
					isPrivateRepository,
				})
				expect(modelFiles.get("Cargo.lock")).toBe(lockfileText)
			}
		})

		test(`${inspectionKind} keeps a github.com git dependency for a public repository alone`, () => {
			// mask the ssh address and the address with a token for both
			const snapshotFiles = new Map([["Cargo.toml", GIT_DEPENDENCY_TEXT]])
			const publicFiles = redactInspectionModelFiles(inspectionKind, snapshotFiles, snapshotFiles, {
				isPrivateRepository: false,
			})
			const privateFiles = redactInspectionModelFiles(inspectionKind, snapshotFiles, snapshotFiles, {
				isPrivateRepository: true,
			})
			expect(publicFiles.get("Cargo.toml")).toBe(PUBLIC_GIT_DEPENDENCY_TEXT)
			expect(privateFiles.get("Cargo.toml")).toBe(PRIVATE_GIT_DEPENDENCY_TEXT)
		})

		test(`${inspectionKind} masks every git address if the caller does not know the visibility`, () => {
			// read the whole snapshot, then a selection of the snapshot
			const snapshotFiles = new Map([
				["Cargo.toml", GIT_DEPENDENCY_TEXT],
				["src/main.rs", "fn main() {}"],
			])
			const selectionFiles = new Map([["Cargo.toml", GIT_DEPENDENCY_TEXT]])
			const snapshotModelFiles = redactInspectionModelFiles(inspectionKind, snapshotFiles)
			const selectionModelFiles = redactInspectionModelFiles(inspectionKind, selectionFiles, snapshotFiles)
			expect(snapshotModelFiles.get("Cargo.toml")).toBe(PRIVATE_GIT_DEPENDENCY_TEXT)
			expect(selectionModelFiles.get("Cargo.toml")).toBe(PRIVATE_GIT_DEPENDENCY_TEXT)
		})

		test(`${inspectionKind} keeps crates.io's hosts alone in a Cargo file, and another ecosystem's hosts stay through the same mask`, () => {
			// a Cargo file that names a crates.io address and a public host of another ecosystem
			const configText = 'dl = "https://crates.io/api/v1/crates"\nmirror = "https://repo.maven.apache.org/maven2/"'
			const modelFiles = redactInspectionModelFiles(inspectionKind, new Map([[".cargo/config.toml", configText]]))
			expect(modelFiles.get(".cargo/config.toml")).toBe(
				`dl = "https://crates.io/api/v1/crates"\nmirror = "${ADDRESS_MASK}"`,
			)

			// pass the other ecosystem's hosts to the same mask
			const otherEcosystemText = maskDependencyAddresses({
				unmaskedText: configText,
				publicHosts: ["repo.maven.apache.org/maven2"],
				shouldKeepGitHubAddresses: false,
			})
			expect(otherEcosystemText).toBe(`dl = "${ADDRESS_MASK}"\nmirror = "https://repo.maven.apache.org/maven2/"`)
		})

		test(`${inspectionKind} leaves the same text in a file that is no Cargo file as the other rules leave it`, () => {
			// a document, another tool's files and a Python package file, whose own rule keeps an address with no credential
			const otherPaths = ["docs/registries.md", "config.toml", "pom.xml", "requirements.txt"]
			const snapshotFiles = new Map(otherPaths.map((otherPath) => [otherPath, PRIVATE_REGISTRY_TEXT]))
			expect(redactInspectionModelFiles(inspectionKind, snapshotFiles)).toEqual(snapshotFiles)
		})
	}

	test("a Quality or Tech Stack read with nothing to mask returns the same files", () => {
		// a Cargo file with a crates.io address alone
		const snapshotFiles = new Map([
			["Cargo.lock", 'source = "registry+https://github.com/rust-lang/crates.io-index"'],
			["src/main.rs", "fn main() {}"],
		])
		expect(redactInspectionModelFiles("quality", snapshotFiles)).toBe(snapshotFiles)
		expect(redactInspectionModelFiles("upgrades", snapshotFiles)).toBe(snapshotFiles)
	})

	test("a Security or Performance read shares one masked view for each visibility", () => {
		for (const inspectionKind of ["security", "performance"] as const) {
			// read the same snapshot as a public repository's and as a private one's
			const snapshotFiles = new Map([["Cargo.toml", GIT_DEPENDENCY_TEXT]])
			const publicOptions = { isPrivateRepository: false }
			const publicFiles = redactInspectionModelFiles(inspectionKind, snapshotFiles, snapshotFiles, publicOptions)
			const privateFiles = redactInspectionModelFiles(inspectionKind, snapshotFiles)
			expect(publicFiles.get("Cargo.toml")).toBe(PUBLIC_GIT_DEPENDENCY_TEXT)
			expect(privateFiles.get("Cargo.toml")).toBe(PRIVATE_GIT_DEPENDENCY_TEXT)

			// return each visibility's own view to a later prompt
			expect(redactInspectionModelFiles(inspectionKind, snapshotFiles, snapshotFiles, publicOptions)).toBe(publicFiles)
			expect(redactInspectionModelFiles(inspectionKind, snapshotFiles)).toBe(privateFiles)
		}
	})

	test("every kind's read masks a registry's token in a .cargo folder along with its private address", () => {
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
		const settingsText = `${PRIVATE_REGISTRY_TEXT}\n${toTokenSettings(registryToken, "kettle")}`
		const maskedText = `${MASKED_REGISTRY_TEXT}\n${toTokenSettings(toRedactedSecret(registryToken), toRedactedSecret("kettle"))}`

		// mask both of Cargo's settings files for each kind
		for (const inspectionKind of inspectionKinds) {
			for (const settingsPath of [".cargo/config.toml", "crates/parcel/.cargo/credentials.toml"]) {
				const modelFiles = redactInspectionModelFiles(inspectionKind, new Map([[settingsPath, settingsText]]))
				expect(modelFiles.get(settingsPath)).toBe(maskedText)
			}
		}
	})

	test("every kind's read masks a proxy's address in a .cargo folder", () => {
		// a proxy with no scheme, whose password no address pattern can tell from other text
		const toProxySettings = (proxyAddress: string): string => `[http]\nproxy = "${proxyAddress}"\ncheck-revoke = false`
		const proxyAddress = "parcel-bot:hid'den@proxy.acme.example:8080"
		const snapshotFiles = new Map([[".cargo/config.toml", toProxySettings(proxyAddress)]])
		for (const inspectionKind of inspectionKinds) {
			const modelFiles = redactInspectionModelFiles(inspectionKind, snapshotFiles)
			expect(modelFiles.get(".cargo/config.toml")).toBe(toProxySettings(toRedactedSecret(proxyAddress)))
		}
	})

	test("a token with no closing quote is masked to the end of its line in under a second", () => {
		// a token of 44 backslashes with no closing quote
		const settingsText = `token = "${"\\".repeat(44)}\nprotocol = "sparse"`
		const startedAt = performance.now()
		const modelFiles = redactInspectionModelFiles("quality", new Map([[".cargo/config.toml", settingsText]]))
		expect(performance.now() - startedAt).toBeLessThan(1000)
		expect(modelFiles.get(".cargo/config.toml")).toBe(
			`token = "${toRedactedSecret("\\".repeat(44))}\nprotocol = "sparse"`,
		)
	})

	test("a crate that has the name token keeps its version in a manifest", () => {
		const snapshotFiles = new Map([["Cargo.toml", '[dependencies]\ntoken = "1.0.0-rc1"']])
		for (const inspectionKind of inspectionKinds) {
			expect(redactInspectionModelFiles(inspectionKind, snapshotFiles)).toEqual(snapshotFiles)
		}
	})
})
