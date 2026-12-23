// check which version a Cargo.lock gives each of a package's declarations, and which declarations have none
import { expect, test } from "bun:test"
import { KETTLE_CALL, toCargoLock, toCargoManifest, toCratesIoPackage, toRowLabels } from "./rustPackageTestFixtures"
import { readTestDependencies } from "./sourceReadTestFixtures"

test("each member's row has the version that the lock names for that member", () => {
	const cargoLock = toCargoLock([
		{ name: "api", version: "0.1.0", dependencies: ["kettle 1.2.3"] },
		toCratesIoPackage("kettle", "0.9.4"),
		toCratesIoPackage("kettle", "1.2.3"),
		{ name: "worker", version: "0.1.0", dependencies: ["kettle 0.9.4"] },
	])
	const { dependencies, packageCoverageGaps } = readTestDependencies(
		new Map([
			["Cargo.toml", '[workspace]\nmembers = ["api", "worker"]\n'],
			["Cargo.lock", cargoLock],
			["api/Cargo.toml", toCargoManifest("api", "[dependencies]", 'kettle = "1"')],
			["api/src/main.rs", KETTLE_CALL],
			["worker/Cargo.toml", toCargoManifest("worker", "[dependencies]", 'kettle = "0.9"')],
			["worker/src/main.rs", KETTLE_CALL],
		]),
	)
	expect(packageCoverageGaps).toEqual([])
	expect(toRowLabels(dependencies)).toEqual(["api: kettle@1.2.3", "worker: kettle@0.9.4"])

	// each member's call joins the row of its own package
	for (const dependency of dependencies) {
		expect(dependency.packageCallSites.map(({ filePath }) => filePath)).toEqual([`${dependency.workspace}/src/main.rs`])
	}
})

test("two declarations of one crate each take the listed version that satisfies their own requirement", () => {
	const cargoLock = toCargoLock([
		{ name: "api", version: "0.1.0", dependencies: ["rand 0.7.3", "rand 0.8.5"] },
		toCratesIoPackage("rand", "0.7.3"),
		toCratesIoPackage("rand", "0.8.5"),
	])
	const toRandCrateFiles = (...dependencyLines: string[]): Map<string, string> =>
		new Map([
			["Cargo.toml", toCargoManifest("api", "[dependencies]", ...dependencyLines)],
			["Cargo.lock", cargoLock],
			["src/main.rs", "fn main() {\n    rand::random::<u8>();\n    rand_old::random::<u8>();\n}\n"],
		])
	const { dependencies, packageCoverageGaps } = readTestDependencies(
		toRandCrateFiles('rand = "0.8"', 'rand_old = { package = "rand", version = "0.7" }'),
	)
	expect(
		dependencies.map((dependency) => [
			dependency.declaredPackageName,
			dependency.installedPackageVersion,
			dependency.declarationLine,
		]),
	).toEqual([
		["rand", "0.8.5", 7],
		["rand_old", "0.7.3", 8],
	])

	// a call names the crate and no version, so it joins neither row and the report says why
	for (const dependency of dependencies) {
		expect(dependency).toMatchObject({ packageCallSites: [], isPackageCallCoverageIncomplete: true })
	}
	expect(packageCoverageGaps).toEqual([
		{
			packageName: "rand",
			filePath: "Cargo.toml",
			packageCoverageReason:
				"This package uses more than one version of this crate, so its call sites couldn’t be matched to one version.",
		},
	])

	// a requirement that both listed versions satisfy, or that neither does, guesses no version
	const noOneVersionGap = {
		packageName: "rand",
		filePath: "Cargo.toml",
		packageCoverageReason: "Couldn’t match this requirement to one version in Cargo.lock.",
	}
	for (const cargoRequirement of [">=0.7", "0.9"]) {
		const unresolvedRead = readTestDependencies(toRandCrateFiles(`rand = "${cargoRequirement}"`))
		expect(unresolvedRead.dependencies).toEqual([])
		expect(unresolvedRead.packageCoverageGaps).toEqual([noOneVersionGap])
	}
})

test("a locked version with a build part satisfies its requirement and has no gap", () => {
	// the build part of a version names the bundled library, and Cargo compares no requirement with it
	const cargoLock = toCargoLock([
		{ name: "api", version: "0.1.0", dependencies: ["curl-sys", "openssl-src"] },
		toCratesIoPackage("curl-sys", "0.4.72+curl-8.6.0"),
		toCratesIoPackage("openssl-src", "300.2.3+3.2.1"),
	])
	const manifestText = toCargoManifest("api", "[dependencies]", 'curl-sys = "0.4"', 'openssl-src = "300.2"')
	const { dependencies, packageCoverageGaps } = readTestDependencies(
		new Map([
			["Cargo.toml", manifestText],
			["Cargo.lock", cargoLock],
		]),
	)
	expect(packageCoverageGaps).toEqual([])
	expect(toRowLabels(dependencies)).toEqual([".: curl-sys@0.4.72+curl-8.6.0", ".: openssl-src@300.2.3+3.2.1"])
})

test("with no lock only a requirement of one exact version names the installed version", () => {
	const manifestText = toCargoManifest("api", "[dependencies]", 'kettle = "=1.2.3"', 'teapot = "2"', 'samovar = "=3"')
	const { dependencies, packageCoverageGaps } = readTestDependencies(new Map([["Cargo.toml", manifestText]]))
	expect(toRowLabels(dependencies)).toEqual([".: kettle@1.2.3"])
	expect(dependencies[0]?.lockChecksum).toBeUndefined()
	const packageCoverageReason = "Couldn’t read a Cargo.lock for this package, so the installed version is unknown."
	expect(packageCoverageGaps).toEqual([
		{ packageName: "teapot", filePath: "Cargo.toml", packageCoverageReason },
		{ packageName: "samovar", filePath: "Cargo.toml", packageCoverageReason },
	])
})

test("a lock of thousands of packages resolves a manifest of thousands of declarations", () => {
	// each declaration reads only the lock entries of its own crate, so the read ends within the test's time limit
	const crateNames = Array.from({ length: 2000 }, (_, index) => `crate-${index}`)
	const cargoLock = toCargoLock([
		{ name: "api", version: "0.1.0", dependencies: crateNames },
		...crateNames.map((crateName) => toCratesIoPackage(crateName, "1.0.0")),
	])
	const manifestText = toCargoManifest("api", "[dependencies]", ...crateNames.map((crateName) => `${crateName} = "1"`))
	const { dependencies, packageCoverageGaps } = readTestDependencies(
		new Map([
			["Cargo.toml", manifestText],
			["Cargo.lock", cargoLock],
			["src/main.rs", "fn main() {}\n"],
		]),
	)
	expect(packageCoverageGaps).toEqual([])
	expect(dependencies).toHaveLength(2000)
})

test("a lock entry that lists more than 16 versions of one crate resolves none of its declarations", () => {
	const readKettleDependencies = (versionCount: number): ReturnType<typeof readTestDependencies> => {
		// the package's entry lists each version of kettle, and the manifest asks for one of them
		const kettleVersions = Array.from({ length: versionCount }, (_, index) => `1.0.${index}`)
		const cargoLock = toCargoLock([
			{
				name: "api",
				version: "0.1.0",
				dependencies: [...kettleVersions.map((kettleVersion) => `kettle ${kettleVersion}`), "teapot"],
			},
			...kettleVersions.map((kettleVersion) => toCratesIoPackage("kettle", kettleVersion)),
			toCratesIoPackage("teapot", "2.0.0"),
		])
		const manifestText = toCargoManifest("api", "[dependencies]", 'kettle = "=1.0.3"', 'teapot = "2"')
		return readTestDependencies(
			new Map([
				["Cargo.toml", manifestText],
				["Cargo.lock", cargoLock],
			]),
		)
	}
	expect(toRowLabels(readKettleDependencies(16).dependencies)).toEqual([".: kettle@1.0.3", ".: teapot@2.0.0"])

	// one version more and the entry lists none of kettle. the other crate keeps its row
	const overLimitRead = readKettleDependencies(17)
	expect(toRowLabels(overLimitRead.dependencies)).toEqual([".: teapot@2.0.0"])
	expect(overLimitRead.packageCoverageGaps).toEqual([
		{
			packageName: "kettle",
			filePath: "Cargo.toml",
			packageCoverageReason: "Couldn’t match this requirement to one version in Cargo.lock.",
		},
	])
})
