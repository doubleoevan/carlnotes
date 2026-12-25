import { expect, test } from "bun:test"
import { toGoSum } from "./goModuleTestFixtures"
import { groupPackageChanges } from "./groupPackageChanges"
import { packageChangeCandidates } from "./packageChangeCandidates"
import { files as npmFiles } from "./packageChangeTestFixtures"
import { toPackageVersionKey } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { supportsPackageRelease } from "./packageReleaseSupport"
import { readPythonProject } from "./pythonProjects"
import { comparePythonVersions, isStablePythonVersion, pythonMarkerApplies, satisfiesPython } from "./pythonVersions"
import { readTestDependencies, readTestSource } from "./sourceReadTestFixtures"
import { verifyPackageChanges } from "./verifyPackageChanges"

test("preserve Python distribution spellings, exact lines, pins, markers and declarations across locks", () => {
	const files = new Map([
		[
			"pyproject.toml",
			'[project]\nrequires-python=">=3.12"\ndependencies=["PyYAML>=6", "httpx>=0.25"]\n[project.optional-dependencies]\ncli=["rich==13.9.0"]',
		],
		[
			"uv.lock",
			'[[package]]\nname="pyyaml"\nversion="6.0.2"\nsource={registry="https://pypi.org/simple"}\n[[package]]\nname="httpx"\nversion="0.28.1"\n[[package]]\nname="indirect"\nversion="1.2.3"',
		],
		["app.py", "import yaml as data\nimport httpx\n\ndef load(source):\n    return data.safe_load(source)\n"],
		[
			"other/pyproject.toml",
			'[tool.poetry.dependencies]\npython="^3.11"\nhttpx="^0.28"\n[tool.poetry.group.dev.dependencies]\npytest="~8.3"',
		],
		[
			"other/poetry.lock",
			'[[package]]\nname="httpx"\nversion="0.28.0"\n[[package]]\nname="pytest"\nversion="8.3.1"\ngroups=["dev"]',
		],
		["old/Pipfile", "[packages]\nrequests='*'\n[dev-packages]\nruff='*'"],
		[
			"old/Pipfile.lock",
			JSON.stringify({ default: { requests: { version: "==2.30.0" } }, develop: { ruff: { version: "==0.6.0" } } }),
		],
	])
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(packageCoverageGaps).toEqual([])
	expect(dependencies.map((row) => `${row.packageName}@${row.installedPackageVersion}`).sort()).toEqual([
		"httpx@0.28.0",
		"httpx@0.28.1",
		"pytest@8.3.1",
		"pyyaml@6.0.2",
		"requests@2.30.0",
		"rich@13.9.0",
		"ruff@0.6.0",
	])
	expect(dependencies.find((row) => row.packageName === "pyyaml")).toMatchObject({
		declarationLine: 3,
		packageCallSites: [{ line: 5, api: "safe_load", symbolName: "data" }],
	})
})

test("follow requirements includes once and retain constraints without promoting them to direct dependencies", () => {
	const files = new Map([
		[
			"requirements.txt",
			"-r requirements/base.in\n-c constraints.txt\nbad==1.0.0\nbad==2.0.0\nprivate @ file:///module",
		],
		["requirements/base.in", "-r ../requirements.txt\nrequests>=2.0 \\\n    --hash=sha256:deadbeef\n"],
		["constraints.txt", "requests==2.32.0\nindirect==1.0.0"],
	])
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(dependencies).toMatchObject([
		{
			packageName: "requests",
			installedPackageVersion: "2.32.0",
			declarationPath: "requirements/base.in",
			declarationLine: 2,
		},
	])
	expect(packageCoverageGaps.length).toBeGreaterThanOrEqual(2)
	expect(comparePythonVersions("1.0.post1", "1.0.0")).toBe(1)
	expect(comparePythonVersions("1!1.0", "2.0")).toBe(1)
	// Exclude development and prerelease builds from stable targets.
	expect(isStablePythonVersion("1.1rc3")).toBe(false)
	expect(isStablePythonVersion("1.0.dev4")).toBe(false)
	expect(satisfiesPython("3.11", "~=3.10,!=3.10.*")).toBe(true)
	expect(satisfiesPython("0.4.0", "^0.3.2")).toBe(false)
})

test("the frozen Python fixture verifies all three actions, their Fix Prompts and both exclusions offline", async () => {
	// Use the same detector, release rules, grouping and finding verification as the paid ranking.
	const fixture = await Bun.file("evals/inspection-findings/tech-stack-python.json").json()
	const files = new Map<string, string>(Object.entries(fixture.files))
	const source = readTestSource(files, "upgrades")
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(packageCoverageGaps).toEqual([])
	function evidence(name: string): PackageReleaseEvidence {
		const row = fixture.sources[name]
		return {
			...row,
			latestStablePackageVersion: row.latest,
			packageMetadataByVersion: row.versions,
			publishedAtByPackageVersion: row.dates,
		}
	}
	const rows = dependencies.flatMap((dependency) => {
		const replacement = fixture.sources[dependency.packageName].alternative
		return packageChangeCandidates(
			dependency,
			evidence(dependency.packageName),
			replacement,
			replacement ? evidence(replacement) : undefined,
			new Date("2026-12-08"),
		)
	})
	// Retain a declaration review when a retired package has no verified use to migrate.
	const legacy = dependencies.find((row) => row.packageName === "parcel-legacy")
	if (!legacy) {
		throw new Error("Missing retired package")
	}
	const fallback = packageChangeCandidates(
		{ ...legacy, packageCallSites: [] },
		evidence("parcel-legacy"),
		"parcel-next",
		evidence("parcel-next"),
		new Date("2026-12-08"),
	)
	expect(fallback).toMatchObject([{ packageChangeKinds: ["Deprecations"], declarationPath: "pyproject.toml" }])
	expect(fallback[0]?.replacementPackageName).toBeUndefined()
	// Check every verified path and the precise prompt guidance.
	const changes = groupPackageChanges({ packageChanges: rows, dependencies, snapshotFiles: files })
	expect(changes.map((row) => row.packageName)).toEqual(["parcel-reader", "parcel-legacy", "parcel-check"])
	for (const row of changes) {
		expect(row).toMatchObject({ ecosystem: "pypi", declaringWorkspacePaths: ["."], declarationPath: "pyproject.toml" })
	}
	// link the declaration and both call sites to verified Inspection Findings
	const verifyPackageChangesResult = verifyPackageChanges({
		orderedPackageChanges: changes,
		dependencies,
		snapshotFiles: files,
		packageManifests: source.packageManifests,
	})
	expect(
		verifyPackageChangesResult.inspectionFindings.map((inspectionFinding) => inspectionFinding.filePath).sort(),
	).toEqual(fixture.planted.sort())
	for (const inspectionFinding of verifyPackageChangesResult.inspectionFindings) {
		expect(inspectionFinding.fix).toBe(fixture.expected[inspectionFinding.filePath].slice(1).join("\n"))
	}
})

test("match the full Python API in a release note before associating a method with its callers", () => {
	const files = new Map([
		["requirements.txt", "requests==2.0.0"],
		["app.py", "import requests\nrequests.get(url)\nrequests.Session.get(s, url)"],
	])
	const { dependencies } = readTestDependencies(files)
	const dependency = dependencies[0]
	if (!dependency) {
		throw Error("missing package")
	}
	// Distinguish top-level calls from the same method on another object.
	const url = "https://pypi.org/project/requests/2.1.0/"
	const evidence: PackageReleaseEvidence = {
		url,
		ecosystem: "pypi",
		archived: false,
		latestStablePackageVersion: "2.1.0",
		packageMetadataByVersion: { "2.1.0": {} },
		publishedAtByPackageVersion: { "2.1.0": "2026-03-01" },
		changes: ["Introduces requests.get()", "Adds Session.get()", "requests.Session.get now supports streaming"].map(
			(text) => ({ text, url, version: "2.1.0" }),
		),
	}
	const changes = packageChangeCandidates(dependency, evidence, undefined, undefined, new Date("2026-05-01"))
	expect(changes.map((row) => row.packageCallSites.map((site) => site.api))).toEqual([
		["get"],
		["Session.get"],
		["Session.get"],
	])
})

test("preserve grouped Python markers and check dependencies above a strict lower bound", () => {
	const condition = "(python_version < '3.11' or python_version >= '3.12') and python_version >= '3.10'"
	expect(pythonMarkerApplies(condition, "3.9")).toBe(false)
	expect(pythonMarkerApplies(condition, "3.10")).toBe(true)
	expect(pythonMarkerApplies(condition, "3.11")).toBe(false)
	expect(pythonMarkerApplies(condition, "3.12")).toBe(true)
	// Resolve both sides of the first minor boundary after an exclusive minimum.
	const files = new Map([
		[
			"pyproject.toml",
			`[project]
requires-python=">3.10,<3.14"
dependencies=["httpx==0.26.0; python_version < '3.11'", "httpx==0.28.1; python_version >= '3.11'"]`,
		],
	])
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(packageCoverageGaps).toEqual([])
	expect(dependencies.map((row) => row.installedPackageVersion)).toEqual(["0.26.0", "0.28.1"])
})

test("resolve independent Python lock branches and retain a single aliased use for each installed version", () => {
	// Resolve the old and new supported runtimes independently.
	const files = new Map([
		["pyproject.toml", '[project]\nrequires-python=">=3.10,<3.13"\ndependencies=["httpx>=0.26"]'],
		[
			"uv.lock",
			`[[package]]
name="httpx"
version="0.26.0"
resolution-markers=["python_full_version < '3.12'"]
[[package]]
name="httpx"
version="0.28.1"
resolution-markers=["python_full_version >= '3.12'"]
[[package]]
name="httpx"
version="0.30.0"
resolution-markers=["python_full_version >= '3.13'"]`,
		],
		["app.py", "import httpx as http\nhttp.get(url)"],
	])
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(packageCoverageGaps).toEqual([])
	expect(
		dependencies.map((dep) => [dep.pythonVersion, dep.installedPackageVersion, dep.packageCallSites.length]),
	).toEqual([
		["3.10", "0.26.0", 1],
		["3.12", "0.28.1", 1],
	])
	// Withhold overlapping pins only for the affected runtime.
	files.set("poetry.lock", '[[package]]\nname="httpx"\nversion="0.26.0"')
	const conflict = readTestDependencies(files)
	expect(conflict.dependencies.map((dep) => dep.installedPackageVersion)).toEqual(["0.26.0"])
	expect(conflict.packageCoverageGaps).toMatchObject([{ packageName: "httpx" }])
})

test("a proposed upgrade supports every Python runtime sharing a lock pin", () => {
	const files = new Map([
		["pyproject.toml", '[project]\nrequires-python=">=3.9,<3.13"\ndependencies=["httpx>=0.26"]'],
		["uv.lock", '[[package]]\nname="httpx"\nversion="0.26.0"'],
	])
	const supports = (range: string): boolean => {
		const [dependency] = readTestDependencies(files).dependencies
		if (!dependency) {
			throw new Error("missing shared pin")
		}
		// Require compatibility even between the minimum and maximum supported runtimes.
		const source: PackageReleaseEvidence = {
			packageMetadataByVersion: { "0.28.1": { engines: { python: range } } },
			latestStablePackageVersion: "0.28.1",
			publishedAtByPackageVersion: {},
			url: "https://pypi.org/project/httpx/",
			changes: [],
			archived: false,
		}
		return supportsPackageRelease(dependency, source, "0.28.1")
	}
	expect(supports("<3.11")).toBe(false)
	expect(supports(">=3.9,!=3.11.*")).toBe(false)
	expect(supports(">=3.8,<3.13")).toBe(true)
})

test("an unversioned local uv project preserves independent registry pins", () => {
	const files = new Map([
		["pyproject.toml", '[project]\ndependencies=["httpx>=0.26","internal"]'],
		["uv.lock", '[[package]]\nname="internal"\nsource={editable="."}\n[[package]]\nname="httpx"\nversion="0.28.1"'],
	])
	// Keep the public dependency while withholding the unversioned local one.
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(dependencies).toMatchObject([{ packageName: "httpx", installedPackageVersion: "0.28.1" }])
	expect(packageCoverageGaps).toMatchObject([{ packageName: "internal" }])
})

test("an unknown target platform leaves a coverage gap without hiding unrelated pins", () => {
	// Keep the target platform independent of the worker running the read.
	const files = new Map([
		[
			"pyproject.toml",
			`[project]
requires-python = ">=3.12"
dependencies = ["pytest==8.2.1; sys_platform == 'win32'", "httpx==0.27.1"]`,
		],
	])
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	// Retain the independent dependency and identify the unresolved condition.
	expect(dependencies.map((dependency) => dependency.packageName)).toEqual(["httpx"])
	expect(packageCoverageGaps).toMatchObject([
		{ packageName: "pytest", packageCoverageReason: expect.stringContaining("environment condition") },
	])
})

test("a uv development pin retains its declaration line", () => {
	const files = new Map([["pyproject.toml", '[tool.uv]\ndev-dependencies = [\n  "pytest==8.2.1",\n]']])
	const { dependencies } = readTestDependencies(files)
	expect(dependencies).toMatchObject([{ packageName: "pytest", declarationLine: 3 }])
})

test("keep public requirements beside local installs and binary preferences", () => {
	// keep harmless flags independent from options that redirect package lookups
	const options =
		"-e .\n--editable=./\n--prefer-binary\n--only-binary :all:\n--no-binary=one,two\n--pre\n--require-hashes"
	const files = new Map([["requirements.txt", `${options}\nrequests==2.31.0`]])
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(dependencies).toMatchObject([{ packageName: "requests", declarationLine: 8 }])
	expect(packageCoverageGaps).toEqual([])
	// require the complete line to match before trusting the flags
	for (const unsafe of [
		"--pre --index-url https://internal.invalid",
		"-e ./private",
		"--extra-index-url file:///internal",
	]) {
		files.set("requirements.txt", `${unsafe}\nrequests==2.31.0`)
		expect(readTestDependencies(files).dependencies).toHaveLength(0)
	}
})

test("private source declarations apply to every spelling and file in the project", () => {
	// Keep duplicate public-looking pins from overriding a private declaration.
	for (const settings of [
		'[tool.uv]\nindex-url = "https://private.invalid"',
		'[tool.uv]\nextra-index-url = ["https://private.invalid"]',
		'[tool.uv]\nfind-links = ["./wheels"]',
		"[tool.uv]\nno-index = true",
		'[tool.poetry.dependencies]\nParcel_A = { path = "./private" }',
		'[project]\ndependencies = ["parcel_a @ file:///private"]',
	]) {
		const files = new Map([
			["pyproject.toml", settings],
			["requirements.txt", "parcel-a==1.0.0"],
		])
		const result = readTestDependencies(files)
		expect(result.dependencies, settings).toHaveLength(0)
		expect(result.packageCoverageGaps.length, settings).toBeGreaterThan(0)
	}
})

test("a local uv replacement also applies to later requirements declarations", () => {
	const files = new Map([
		["pyproject.toml", '[project]\ndependencies=["widget==1.0"]\n[tool.uv.sources]\nwidget={path="../local"}'],
		["requirements.txt", "widget==1.0\nhttpx==0.28.1"],
	])
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(dependencies.map((row) => row.packageName)).toEqual(["httpx"])
	expect(packageCoverageGaps.length).toBeGreaterThan(0)
})

test("bind similarly named npm and Python packages beside an independent Go module", () => {
	const files = new Map([...npmFiles].map(([path, text]) => [path, text.replace("^1.0.0", "1.0.0")]))
	files.set("requirements.txt", "pages==1.0.0")
	files.set("app.py", "import pages as p\np.page()")
	// Verify the module separately under its own manifest.
	files.set("gateway/go.mod", "module example.com/app\ngo 1.23\nrequire github.com/example/pages v1.0.0\n")
	files.set("gateway/go.sum", toGoSum("github.com/example/pages v1.0.0"))
	files.set("gateway/main.go", 'package main\nimport "github.com/example/pages"\nfunc main(){ pages.New() }')
	const { dependencies } = readTestDependencies(files)
	expect(new Set(dependencies.map(toPackageVersionKey)).size).toBe(3)
	// Require the call binding and declaration to agree on each ecosystem.
	const uses = Object.fromEntries(
		dependencies.map((row) => [row.ecosystem ?? "npm", row.packageCallSites.map((site) => site.filePath)]),
	)
	expect(uses).toEqual({ npm: ["src/export.ts"], pypi: ["app.py"], go: ["gateway/main.go"] })
	expect(dependencies.find((row) => row.ecosystem === "pypi")?.declarationPath).toBe("requirements.txt")
})

test("prefer the first line in a dependency group and fall back to the first spelling in the file", () => {
	const path = "pyproject.toml"
	const text = '[project]\ndependencies=["httpx"]\n[project.optional-dependencies]\ncli=["httpx"]\ntest=["httpx"]'
	const requires = [
		{ packageName: "httpx", group: "project", line: 2 },
		{ packageName: "httpx", group: "project.optional-dependencies.cli", line: 4 },
		{ packageName: "httpx", group: "project.optional-dependencies.cli", line: 5 },
	]
	// Leave one group unindexed to exercise the fallback.
	const manifests = new Map([[path, { path, manifestKind: "python" as const, requires }]])
	const project = readPythonProject([path], new Map([[path, text]]), manifests, [])
	expect(project.declarations.map(({ line }) => line)).toEqual([2, 4, 2])
})

test("keep a dependency named extras on its own line after an inline table or a list of extras", () => {
	const table = 'requests = { version = "*", extras = ["socks"] }\nextras = "1.0.0"'
	for (const [path, text] of [
		["Pipfile", `[packages]\n${table}`],
		["pyproject.toml", `[tool.poetry.dependencies]\n${table}`],
		["pyproject.toml", '[project]\ndependencies = ["requests[socks,extras]",\n "extras==1.0.0"]'],
	] as const) {
		// Keep the original source locations before the manifest reader selects the first declaration.
		const { packageManifests } = readTestSource(new Map([[path, text]]), "upgrades")
		expect(packageManifests).toMatchObject([
			{
				path,
				requires: [
					{ packageName: "requests", line: 2 },
					{ packageName: "extras", line: 3 },
				],
			},
		])
	}
})

test("ignore multiline project metadata before and after the dependency list", () => {
	const source = `[project]
keywords = [
  "httpx",
]
dependencies = [
  "httpx[socks]>=1,<3", # ] "example"
  "anyio==4.0.0",
]
classifiers = [
  "Other",
]
[tool.uv]
environments = [
  "ignored",
]
dev-dependencies = [
  "pytest==8.2.1",
]`
	// Verify source facts before any join can hide a spurious declaration.
	const read = readTestSource(new Map([["pyproject.toml", source]]), "upgrades")
	expect(read.packageManifests.find((entry) => entry.manifestKind === "python")?.requires).toEqual([
		{ group: "project", packageName: "httpx", line: 6 },
		{ group: "project", packageName: "anyio", line: 7 },
		{ group: "tool.uv", packageName: "pytest", line: 17 },
	])
})

test("keep repeated distributions attached to their own extras and dependency groups", () => {
	const path = "pyproject.toml"
	const text = '[project.optional-dependencies]\napi=["httpx"]\ncli=[\n "httpx"]\n[dependency-groups]\ntest=["httpx"]'
	const files = new Map([[path, text]])
	const read = readTestSource(files, "upgrades")
	const project = readPythonProject(
		[path],
		files,
		new Map(read.packageManifests.map((entry) => [entry.path, entry])),
		[],
	)
	expect(project.declarations.map(({ group, line }) => [group, line])).toEqual([
		["project.optional-dependencies.api", 2],
		["project.optional-dependencies.cli", 4],
		["dependency-groups.test", 6],
	])
})

test("apply only the marker for the matching Poetry lock group without losing unrelated pins", () => {
	const manifest =
		'[tool.poetry.dependencies]\npython="3.11"\nhttpx="^0.28"\n[tool.poetry.group.dev.dependencies]\npytest="^8"'
	const lock = `[[package]]
name="httpx"
version="0.28.0"
groups=["main","dev"]
markers={main="python_version >= '3.12'", dev="python_version < '3.12'"}
[[package]]
name="httpx"
version="0.28.1"
groups=["main","dev"]
markers={main="python_version < '3.12'", dev="python_version >= '3.12'"}
[[package]]
name="pytest"
version="8.3.1"
groups=["dev"]`
	const files = new Map([
		["pyproject.toml", manifest],
		["poetry.lock", lock],
	])
	// Match the main branch independently of the development environment.
	const { dependencies, packageCoverageGaps } = readTestDependencies(files)
	expect(packageCoverageGaps).toEqual([])
	expect(dependencies.map((dep) => dep.installedPackageVersion).sort()).toEqual(["0.28.1", "8.3.1"])
})

test("respect a Poetry interpreter caret and an independent environment marker", () => {
	for (const [python, expected] of [
		["3.9", 0],
		["3.10", 1],
		["3.11", 1],
		["3.12", 0],
		["4.0", 0],
	] as const) {
		const project = `[tool.poetry.dependencies]
python="${python}"
httpx={ version="0.28.0", python="^3.10", markers="python_version < '3.12'" }`
		// Reject incompatible runtimes even if the explicit marker matches.
		const { dependencies, packageCoverageGaps } = readTestDependencies(new Map([["pyproject.toml", project]]))
		expect(packageCoverageGaps).toEqual([])
		expect(dependencies).toHaveLength(expected)
	}
})
