// check that a repository's TOML files parse, and that a file with too many keys in a table is refused before the parse
// and leaves the gap of a file that does not parse
import { expect, spyOn, test } from "bun:test"
import { files as npmFiles } from "./packageChangeTestFixtures"
import { parseRepositoryToml } from "./parseRepositoryToml"
import { SLOW_TOML_TABLE } from "./repositoryReaderTestFixtures"
import { toCargoManifest } from "./rustPackageTestFixtures"
import { readTestDependencies } from "./sourceReadTestFixtures"

// join the text that each of many numbered names adds to a file
const toNumberedText = (nameCount: number, toText: (name: string) => string): string =>
	Array.from({ length: nameCount }, (_, nameIndex) => toText(`name${nameIndex}`)).join("")

const PACKAGE_COUNT = 3000
const KEY_COUNT = 5000
const FILE_HASH = "0123456789abcdef".repeat(4)

test("a lockfile of 3,000 packages parses in each format", () => {
	// Cargo's first format has one key for each package in its last table, and so does Poetry's
	const cratesIoSource = "registry+https://github.com/rust-lang/crates.io-index"
	const cargoLock = `${toNumberedText(
		PACKAGE_COUNT,
		(name) => `[[package]]\nname = "${name}"\nversion = "1.0.0"\nsource = "${cratesIoSource}"\n\n`,
	)}[metadata]\n${toNumberedText(PACKAGE_COUNT, (name) => `"checksum ${name} 1.0.0 (${cratesIoSource})" = "${FILE_HASH}"\n`)}`
	const poetryLock = `${toNumberedText(
		PACKAGE_COUNT,
		(name) => `[[package]]\nname = "${name}"\nversion = "1.0.0"\n\n[package.dependencies]\nhttpx = ">=0.28"\n\n`,
	)}[metadata.files]\n${toNumberedText(
		PACKAGE_COUNT,
		(name) => `${name} = [\n    {file = "${name}-1.0.0.tar.gz", hash = "sha256:${FILE_HASH}"},\n]\n`,
	)}`

	// uv writes the files of a package as inline tables in the package's own table
	const uvLock = toNumberedText(
		PACKAGE_COUNT,
		(name) =>
			`[[package]]\nname = "${name}"\nversion = "1.0.0"\nsource = { registry = "https://pypi.org/simple" }\nwheels = [\n    { url = "https://files.pythonhosted.org/${name}.whl", hash = "sha256:${FILE_HASH}", size = 1 },\n]\n\n`,
	)
	for (const lockText of [cargoLock, poetryLock, uvLock]) {
		expect((parseRepositoryToml(lockText) as { package: unknown[] }).package).toHaveLength(PACKAGE_COUNT)
	}
})

test("a table with too many keys is refused before the parse, in each form that TOML gives a key", () => {
	const parseToml = spyOn(Bun.TOML, "parse")
	const slowTexts = [
		SLOW_TOML_TABLE,
		toNumberedText(KEY_COUNT, (name) => `"${name}" = 1\n`),
		`table = { ${toNumberedText(KEY_COUNT, (name) => `${name} = 1, `)} }`,
		toNumberedText(KEY_COUNT, (name) => `[${name}]\n`),
		toNumberedText(KEY_COUNT, (name) => `[parent.${name}]\nversion = "1"\n`),
		toNumberedText(KEY_COUNT, (name) => `parent.${name} = 1\n`),
		// a table of 1,000 keys that each later header walks through
		`${toNumberedText(1000, (name) => `[parent.${name}]\n`)}${"[[parent.name0.list]]\n".repeat(KEY_COUNT)}`,
	]
	for (const slowText of slowTexts) {
		expect(() => parseRepositoryToml(slowText)).toThrow(RangeError)
	}
	expect(parseToml).not.toHaveBeenCalled()
	parseToml.mockRestore()

	// a text that is no TOML is another error
	expect(() => parseRepositoryToml("[package\nname = ")).toThrow(SyntaxError)
})

test("a string or a comment neither hides the keys after it nor adds the marks inside it", () => {
	const textsBeforeTable = [
		'text = "a \\" b"',
		"text = 'C:\\'",
		'text = """one "quoted" word"""""',
		"text = '''it's'''''",
		'text = """\\""" and more"""',
		"# it's a [comment] = {",
		'list = [\n    "]", # an "unclosed [comment\n]',
		'"a.b\\"]" = { "c=" = 1 }',
	]
	for (const textBeforeTable of textsBeforeTable) {
		// the text parses alone and with a small table after it. a slow table after it is still found
		expect(parseRepositoryToml(`${textBeforeTable}\n[small]\nkey = 1\n`)).toHaveProperty("small", { key: 1 })
		expect(() => parseRepositoryToml(`${textBeforeTable}\n${SLOW_TOML_TABLE}`)).toThrow(RangeError)
	}

	// thousands of marks inside one string or one comment are no keys
	const markText = "[a.b] = { c = 1 }\n".repeat(KEY_COUNT)
	expect(parseRepositoryToml(`text = """\n${markText}"""\n`)).toEqual({ text: markText })
	expect(parseRepositoryToml(markText.replaceAll("[", "# ["))).toEqual({})
})

test("a file with too many keys leaves what a file that does not parse leaves, beside the other packages", () => {
	const lockReason = "Couldn’t parse the Python lockfile."
	const projectReason = "Couldn’t parse Python project metadata."
	// a crate at an exact version keeps its row with no lock, and its package names a Rust version of its own
	const cargoManifest = toCargoManifest("tea", 'rust-version = "1.80"', "[dependencies]", 'kettle = "=1.2.3"')
	const crateLabel = "kettle@1.2.3 on Rust 1.80"
	const pyproject = '[project]\nname = "tea"\ndependencies = ["httpx>=0.28"]\n'

	// read an npm package beside a project's files, and return the report's rows and the reasons it gives for one file
	const readReport = (filePath: string, projectFiles: [string, string][]): { rows: string[]; reasons: string[] } => {
		const npmLock = JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })
		const { dependencies, packageCoverageGaps } = readTestDependencies(
			new Map([...npmFiles, ["package-lock.json", npmLock], ...projectFiles]),
		)
		const rows = dependencies.map(({ packageName, installedPackageVersion, rustVersion }) => {
			const packageLabel = `${packageName}@${installedPackageVersion}`
			return rustVersion ? `${packageLabel} on Rust ${rustVersion}` : packageLabel
		})
		const fileGaps = packageCoverageGaps.filter((gap) => gap.filePath === filePath)
		return { rows, reasons: fileGaps.map((gap) => gap.packageCoverageReason) }
	}

	// each file with the project around it, the rows that stay and the reasons that name the file
	const fileCases: { filePath: string; projectFiles?: [string, string][]; crateRows?: string[]; reasons: string[] }[] =
		[
			{
				filePath: "Cargo.lock",
				projectFiles: [["Cargo.toml", cargoManifest]],
				crateRows: [crateLabel],
				reasons: ["Couldn’t parse Cargo.lock."],
			},
			{
				filePath: "rust-toolchain.toml",
				projectFiles: [["Cargo.toml", cargoManifest]],
				crateRows: [crateLabel],
				reasons: [],
			},
			{ filePath: "uv.lock", projectFiles: [["pyproject.toml", pyproject]], reasons: [lockReason] },
			{ filePath: "poetry.lock", projectFiles: [["pyproject.toml", pyproject]], reasons: [lockReason] },
			{ filePath: "pyproject.toml", reasons: [projectReason] },
			{ filePath: "Pipfile", reasons: [projectReason] },
		]
	for (const { filePath, projectFiles = [], crateRows = [], reasons } of fileCases) {
		const expectedReport = { rows: ["pages@1.0.0", ...crateRows], reasons }
		expect(readReport(filePath, [...projectFiles, [filePath, SLOW_TOML_TABLE]])).toEqual(expectedReport)
		expect(readReport(filePath, [...projectFiles, [filePath, "[slow\nkey = "]])).toEqual(expectedReport)
	}
})
