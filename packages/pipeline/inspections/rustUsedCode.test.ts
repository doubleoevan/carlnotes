// Cleanup on Rust code that is used in a way which no plain import or call shows
import { expect, test } from "bun:test"
import { toCargoManifest } from "./rustPackageTestFixtures"
import { runTestQualityChecks } from "./sourceReadTestFixtures"

const ORDERS_TEXT = "pub fn run() {}\n"
const ORDERS_MAIN_TEXT = "mod api;\nmod orders;\nfn main() {\n\tapi::list();\n}\n"

type RustProgram = { dependencyLines?: string[]; programFiles: Record<string, string> }

// the lines of each Cleanup lead on a program that stays off every registry
async function readCleanupLeads({ dependencyLines = [], programFiles }: RustProgram): Promise<string[]> {
	const manifestText = toCargoManifest("app", "publish = false", "", ...dependencyLines)
	const qualityCandidates = await runTestQualityChecks(
		new Map([["Cargo.toml", manifestText], ...Object.entries(programFiles)]),
	)
	const cleanupLeads = qualityCandidates.filter(({ subject }) => subject === "cleanup")
	return cleanupLeads.map(({ checkName, path, line }) => `${checkName} ${path}:${line}`)
}

// each program uses its every file and function. a lead on any of them is a false report
const USED_FUNCTIONS: Record<string, Record<string, string>> = {
	"a path in the tokens of a macro call": {
		"src/main.rs": "mod orders;\nfn main() {\n\tassert!(3 > orders::run());\n}\n",
		"src/orders.rs": ORDERS_TEXT,
	},
	"a path in a repeated group of a macro's body": {
		"src/main.rs": "#[macro_use]\nmod macros;\nmod orders;\nfn main() {\n\tstart!(a);\n}\n",
		"src/macros.rs": "macro_rules! start {\n\t($($name:ident),*) => {\n\t\t$( $crate::orders::run(); )*\n\t};\n}\n",
		"src/orders.rs": ORDERS_TEXT,
	},
	"a path in the attribute of a field": {
		"src/main.rs": ORDERS_MAIN_TEXT,
		"src/api.rs": "pub struct Row {\n\t#[arg(value_parser = crate::orders::run)]\n\tsize: u32,\n}\npub fn list() {}\n",
		"src/orders.rs": ORDERS_TEXT,
	},
	"a path that an attribute writes as text": {
		"src/main.rs": ORDERS_MAIN_TEXT,
		"src/api.rs": 'pub struct Row {\n\t#[serde(default = "crate::orders::run")]\n\tsize: u32,\n}\npub fn list() {}\n',
		"src/orders.rs": ORDERS_TEXT,
	},
	"the module that serde's with names": {
		"src/main.rs": ORDERS_MAIN_TEXT,
		"src/api.rs": 'pub struct Row {\n\t#[serde(with = "crate::orders")]\n\tsize: u32,\n}\npub fn list() {}\n',
		"src/orders.rs": "pub fn serialize() {}\npub fn deserialize() {}\n",
	},
	"a module that another file exports again": {
		"src/main.rs": "mod services;\nfn main() {\n\tservices::sales::run();\n}\n",
		"src/services.rs": "mod inner;\npub use inner::orders as sales;\n",
		"src/services/inner.rs": "pub mod orders;\n",
		"src/services/inner/orders.rs": ORDERS_TEXT,
	},
	"a module that a prelude brings in": {
		"src/main.rs": `mod prelude;\n${ORDERS_MAIN_TEXT}`,
		"src/prelude.rs": "pub use crate::orders;\n",
		"src/api.rs": "use crate::prelude::*;\npub fn list() {\n\torders::run();\n}\n",
		"src/orders.rs": ORDERS_TEXT,
	},
	"a file for each condition": {
		"src/main.rs":
			'#[cfg_attr(unix, path = "unix.rs")]\n#[cfg_attr(windows, path = "windows.rs")]\nmod platform;\nfn main() {\n\tplatform::open();\n}\n',
		"src/unix.rs": "pub fn open() {}\n",
		"src/windows.rs": "pub fn open() {}\n",
	},
	// no file binds the first name of these paths, so every word of the file counts as a use
	"a path that a macro's body starts at its caller": {
		"src/main.rs": "#[macro_use]\nmod macros;\nmod orders;\nfn main() {\n\tstart!();\n}\n",
		"src/macros.rs": "macro_rules! start {\n\t() => {\n\t\torders::run()\n\t};\n}\n",
		"src/orders.rs": ORDERS_TEXT,
	},
	"a path that starts with another name of the crate": {
		"src/main.rs": `extern crate self as krate;\n${ORDERS_MAIN_TEXT}`,
		"src/api.rs": "pub fn list() {\n\tkrate::orders::run();\n}\n",
		"src/orders.rs": ORDERS_TEXT,
	},
}

test.each(Object.entries(USED_FUNCTIONS))("a function is used by %s", async (_use, programFiles) => {
	expect(await readCleanupLeads({ programFiles })).toEqual([])
})

test("a function that a file with an unexplained path does not name is still reported", async () => {
	const programFiles = {
		"src/main.rs": "#[macro_use]\nmod macros;\nmod orders;\nfn main() {\n\tstart!();\n}\n",
		"src/macros.rs": "macro_rules! start {\n\t() => {\n\t\torders::run()\n\t};\n}\npub fn write_log() {}\n",
		"src/orders.rs": "pub fn run() {}\npub fn cancel_all() {}\n",
	}
	expect(await readCleanupLeads({ programFiles })).toEqual([
		"unusedExport src/macros.rs:6",
		"unusedExport src/orders.rs:2",
	])
})

// each text uses the kettle crate. a lead on its declaration is a false report
const USED_CRATES: Record<string, string> = {
	"the attribute of a field": "struct Row {\n\t#[arg(value_parser = kettle::parse)]\n\tsize: u32,\n}",
	"the name of a field's attribute": "#[derive(Clone)]\nstruct Row {\n\t#[kettle(skip)]\n\tsize: u32,\n}",
	"the text of an attribute": 'struct Row {\n\t#[serde_as(as = "Vec<kettle::Cup>")]\n\tcups: Vec<u32>,\n}',
	"a type in a macro's body": "macro_rules! hold {\n\t() => {\n\t\tBox<dyn ::kettle::Pour>\n\t};\n}",
	"a repeated group of a macro's body":
		"macro_rules! boil {\n\t($($cup:expr),*) => {\n\t\t$( kettle::boil($cup); )*\n\t};\n}",
	"a comparison in the tokens of a macro call": "fn check() {\n\tassert!(3 > kettle::LIMIT);\n}",
	"a function with the crate's name": "fn kettle() {\n\tkettle::boil();\n}",
	"a macro with the crate's name": "macro_rules! kettle {\n\t() => {\n\t\tkettle::pour!()\n\t};\n}",
}

test.each(Object.entries(USED_CRATES))("a crate is used by %s", async (_use, mainText) => {
	const programFiles = { "src/main.rs": `${mainText}\nfn main() {}\n` }
	expect(await readCleanupLeads({ dependencyLines: ["[dependencies]", 'kettle = "1"'], programFiles })).toEqual([])
})

test("only a dependency of the program or its build script is reported if no file names it", async () => {
	const dependencyLines = ["[dependencies]", 'kettle = "1"', "", "[dev-dependencies]", 'teapot = "1"']
	const programFiles = { "src/main.rs": "fn main() {}\n" }
	expect(await readCleanupLeads({ dependencyLines, programFiles })).toEqual(["declaredDependency Cargo.toml:9"])
})
