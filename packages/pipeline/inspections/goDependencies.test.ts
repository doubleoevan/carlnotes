import { expect, test } from "bun:test"
import { GO_SUM_HASH, toGoSum } from "./goModuleTestFixtures"
import { supportsPackageRelease } from "./packageReleaseSupport"
import { readTestDependencies } from "./sourceReadTestFixtures"

test("a module's direct requirements read at the versions go.sum confirms", () => {
	const { dependencies, packageCoverageGaps } = readTestDependencies(
		new Map([
			[
				"gateway/go.mod",
				[
					"module example.com/freight/gateway",
					"go 1.23",
					"toolchain go1.24.2",
					"require (",
					"\tgithub.com/go-chi/chi/v5 v5.1.0",
					"\tgithub.com/jackc/pgx/v5 v5.6.0",
					"\tgithub.com/lib/pq v1.10.9",
					"\tgolang.org/x/sync v0.7.0 // indirect",
					"\texample.com/shared/money v0.1.0",
					"\texample.com/freight/rates v0.0.0",
					"\tgithub.com/old/cache v1.0.0",
					"\tgithub.com/pinned/queue v1.0.0",
					")",
					"replace example.com/shared/money => ../money",
					"replace github.com/old/cache => github.com/fork/cache v1.0.1",
					"replace github.com/pinned/queue v1.0.0 => github.com/pinned/queue v1.0.4",
				].join("\n"),
			],
			["rates/go.mod", "module example.com/freight/rates\n"],
			[
				"gateway/go.sum",
				`${toGoSum("github.com/go-chi/chi/v5 v5.1.0", "github.com/jackc/pgx/v5 v5.6.0", "github.com/pinned/queue v1.0.4")}\ngithub.com/lib/pq v1.10.9/go.mod ${GO_SUM_HASH}`,
			],
			[
				"gateway/main.go",
				[
					"package main",
					'import "github.com/go-chi/chi/v5"',
					'import "github.com/go-chi/chi/v5/middleware"',
					'import "golang.org/x/sync/errgroup"',
					"func main() {",
					"\trouter := chi.NewRouter()",
					"\trouter.Use(middleware.Logger)",
					"\tvar group errgroup.Group",
					"}",
				].join("\n"),
			],
		]),
	)

	// indirect and local modules are left out. a module replaced by another module or unconfirmed in go.sum leaves a gap
	expect(
		dependencies.map(({ packageName, installedPackageVersion, workspace }) => [
			workspace,
			packageName,
			installedPackageVersion,
		]),
	).toEqual([
		["gateway", "github.com/go-chi/chi/v5", "v5.1.0"],
		["gateway", "github.com/jackc/pgx/v5", "v5.6.0"],
		["gateway", "github.com/pinned/queue", "v1.0.4"],
	])
	expect(
		packageCoverageGaps.map(({ packageName, packageCoverageReason }) => [packageName, packageCoverageReason]),
	).toEqual([
		["github.com/lib/pq", "Couldn’t confirm v1.10.9 in go.sum."],
		["github.com/old/cache", "Another module replaces this one, so its own releases don’t apply."],
	])

	// a call into a package inside the module counts as one of the module's calls
	expect(dependencies[0]?.packageCallSites).toEqual([
		{
			filePath: "gateway/main.go",
			symbolName: "chi",
			line: 6,
			api: "NewRouter",
			subpath: undefined,
			simpleFetch: undefined,
		},
		{
			filePath: "gateway/main.go",
			symbolName: "middleware",
			line: 7,
			api: "Logger",
			subpath: "middleware",
			simpleFetch: undefined,
		},
	])
	expect(dependencies[0]).toMatchObject({ ecosystem: "go", goVersion: "go1.24.2", packageManager: "go" })
	expect(dependencies[1]?.packageCallSites).toEqual([])
})

test("a workspace's go.work supplies its Go version and shared sums", () => {
	const files = new Map([
		["go.work", "go 1.25.1\nuse ./gateway\n"],
		["go.work.sum", toGoSum("github.com/go-chi/chi/v5 v5.1.0")],
		["gateway/go.mod", "module example.com/gateway\ngo 1.23\nrequire github.com/go-chi/chi/v5 v5.1.0\n"],
	])
	const [dependency] = readTestDependencies(files).dependencies
	expect(dependency?.goVersion).toBe("1.25.1")

	// a release fits if its Go version is not later than the workspace's
	const source = {
		packageMetadataByVersion: { "v5.2.0": { engines: { go: "1.25" } }, "v5.3.0": { engines: { go: "1.26" } } },
	}
	const toSupport = (packageVersion: string): boolean =>
		!!dependency && supportsPackageRelease(dependency, source as never, packageVersion)
	expect(["v5.2.0", "v5.3.0", "v5.4.0"].map(toSupport)).toEqual([true, false, false])
})

test("a go.mod with no Go version or no module line leaves a gap", () => {
	const { dependencies, incomplete, packageCoverageGaps } = readTestDependencies(
		new Map([
			["go.mod", "module example.com/jobs\nrequire github.com/lib/pq v1.10.9\n"],
			["go.sum", toGoSum("github.com/lib/pq v1.10.9")],
			["broken/go.mod", "require github.com/lib/pq v1.10.9\n"],
		]),
	)
	expect(dependencies.map(({ packageName }) => packageName)).toEqual(["github.com/lib/pq"])
	expect(incomplete).toBe(true)
	expect(packageCoverageGaps).toEqual([
		{
			filePath: "go.mod",
			packageName: "github.com/lib/pq",
			packageCoverageReason: "Couldn’t determine the Go version for compatibility checks.",
		},
		{ filePath: "broken/go.mod", packageCoverageReason: "Couldn’t parse the package manifest." },
	])
})

test("a call belongs to the nested module that go.mod requires, also if its parent is required too", () => {
	const { dependencies } = readTestDependencies(
		new Map([
			[
				"go.mod",
				"module example.com/jobs\ngo 1.24\nrequire (\n\tgithub.com/aws/sdk v1.30.0\n\tgithub.com/aws/sdk/service/s3 v1.50.0 // indirect\n)\n",
			],
			["go.sum", toGoSum("github.com/aws/sdk v1.30.0")],
			["main.go", 'package main\n\nimport "github.com/aws/sdk/service/s3"\n\nfunc main() { s3.New() }\n'],
		]),
	)
	expect(dependencies.map(({ packageName, packageCallSites }) => [packageName, packageCallSites.length])).toEqual([
		["github.com/aws/sdk", 0],
	])
})
