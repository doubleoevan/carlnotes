import { afterEach, expect, test } from "bun:test"
import { type SkillRegistry, skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { findMajorRelease, type MajorRelease, toMajorVersionPart } from "./findMajorRelease"
import { REGISTRY_HOSTS, restoreRegistries, type StubPackage, stubRegistries } from "./majorReleaseTestFixtures"

const NOW = new Date("2026-12-31T00:00:00Z")

// a package of each registry except Swift's, because GitHub is the registry of Swift packages
const PACKAGE_NAMES: Partial<Record<SkillRegistry, string>> = {
	npm: "@acme/kettle",
	pypi: "kettle",
	cargo: "kettle",
	go: "example.com/kettle",
	maven: "com.acme:kettle",
	nuget: "Acme.Kettle",
	composer: "acme/kettle",
	rubygems: "kettle",
}

afterEach(restoreRegistries)

// find the major release of the one package that a registry has
function findStubMajorRelease(packageRegistry: SkillRegistry, stubPackage: StubPackage): Promise<MajorRelease | null> {
	const packageName = PACKAGE_NAMES[packageRegistry] ?? ""
	stubRegistries({ [packageRegistry]: { [packageName]: stubPackage } })
	return findMajorRelease(
		{ packageKey: skillPackageKey({ registry: packageRegistry, name: packageName }), packageName },
		{ now: NOW },
	)
}

test.each(Object.entries(PACKAGE_NAMES) as [SkillRegistry, string][])(
	"%s: the newest major version starts at its first usable stable release",
	async (packageRegistry, packageName) => {
		// a Go module's version 2 has a path of its own
		const majorTwoPackageName = packageRegistry === "go" ? `${packageName}/v2` : packageName
		const versionPrefix = packageRegistry === "go" ? "v" : ""
		const toPrefixedVersions = (publishedAtByVersion: Record<string, string>): Record<string, string> =>
			Object.fromEntries(
				Object.entries(publishedAtByVersion).map(([packageVersion, publishedAt]) => [
					`${versionPrefix}${packageVersion}`,
					publishedAt,
				]),
			)
		const majorOneVersions = toPrefixedVersions({ "1.0.0": "2023-05-01", "1.4.0": "2026-10-01" })
		const majorTwoVersions = toPrefixedVersions({ "2.0.0": "2026-11-01", "2.0.1": "2026-11-02", "2.1.0": "2026-11-20" })
		const previewVersion = `${versionPrefix}3.0.0${{ pypi: "b1", rubygems: ".beta1" }[packageRegistry as string] ?? "-beta.1"}`

		// 2.0.0 was withdrawn, and 3.0.0 has only a preview
		const majorTwoPackage: StubPackage = {
			publishedAtByVersion: {
				...(packageRegistry !== "go" && majorOneVersions),
				...majorTwoVersions,
				[previewVersion]: "2026-12-01",
			},
			withdrawnVersions: [`${versionPrefix}2.0.0`],
			repositoryName: "acme/kettle",
		}
		const registryStub = stubRegistries({
			[packageRegistry]: {
				...(packageRegistry === "go" && { [packageName]: { publishedAtByVersion: majorOneVersions } }),
				[majorTwoPackageName]: majorTwoPackage,
			},
		})
		const packageKey = skillPackageKey({ registry: packageRegistry, name: packageName })
		expect(await findMajorRelease({ packageKey, packageName }, { now: NOW })).toMatchObject({
			packageKey: skillPackageKey({ registry: packageRegistry, name: majorTwoPackageName }),
			packageName: majorTwoPackageName,
			packageVersion: `${versionPrefix}2.0.1`,
			publishedAt: new Date("2026-11-02"),
			yearlyMajorVersionCount: 1,
			repositoryUrl: expect.stringContaining("github.com/acme/kettle"),
		})

		// the registry gets no token, and GitHub gets no request
		const requestedHosts = new Set(registryStub.requestedUrls.map((requestedUrl) => new URL(requestedUrl).host))
		expect(
			[...requestedHosts].filter((requestedHost) => !REGISTRY_HOSTS[packageRegistry].includes(requestedHost)),
		).toEqual([])
		expect(registryStub.requestHeaders.some((requestHeader) => requestHeader.has("Authorization"))).toBe(false)
	},
)

test("below 1.0 the second number is the major version", async () => {
	const publishedAtByVersion = {
		"0.15.0": "2025-11-01",
		"0.16.0": "2026-04-01",
		"0.16.4": "2026-05-01",
		"0.17.0": "2026-10-09",
		"0.17.1": "2026-10-20",
	}
	expect(await findStubMajorRelease("pypi", { publishedAtByVersion })).toMatchObject({
		packageVersion: "0.17.0",
		yearlyMajorVersionCount: 2,
	})
	expect(["7.0.2", "v2", "0.17.3", "0", "20040616", "next"].map(toMajorVersionPart)).toEqual([
		"7",
		"2",
		"0.17",
		"0.0",
		undefined,
		undefined,
	])
})

test("a withdrawn version is never the newest major version, but it counts for the year", async () => {
	const publishedAtByVersion = { "4.0.0": "2024-01-01", "5.0.0": "2026-03-01", "6.0.0": "2026-08-01" }
	const majorRelease = await findStubMajorRelease("cargo", { publishedAtByVersion, withdrawnVersions: ["6.0.0"] })
	expect(majorRelease).toMatchObject({ packageVersion: "5.0.0", yearlyMajorVersionCount: 2 })
})

test("the version that npm installs is the newest, although a trial version is higher", async () => {
	const publishedAtByVersion = { "8.4.0": "2026-02-01", "9.0.0": "2026-12-20" }
	expect(await findStubMajorRelease("npm", { publishedAtByVersion, latestVersion: "8.4.0" })).toMatchObject({
		packageVersion: "8.4.0",
	})
})

test.each<[string, SkillRegistry, StubPackage["publishedAtByVersion"]]>([
	["a year", "pypi", { "2025.12.1": "2025-12-01", "2026.1.4": "2026-01-04" }],
	["the last two digits of a year", "pypi", { "25.1": "2025-06-01", "26.0": "2026-01-21" }],
	["a year after a count", "maven", { "9.6.0": "2026-01-10", "9.7.0": "2026-04-01", "26.7.0": "2026-07-10" }],
	["a year from the first version on", "nuget", { "26.1.0": "2026-02-01" }],
])("%s as the first number is no major version", async (_caseName, packageRegistry, publishedAtByVersion) => {
	expect(await findStubMajorRelease(packageRegistry, { publishedAtByVersion })).toBeNull()
})

test("a package that counts up to 26 in 2026 has a new major version", async () => {
	const publishedAtByVersion = { "24.0.0": "2025-07-01", "25.0.0": "2026-01-15", "26.0.0": "2026-07-01" }
	expect(await findStubMajorRelease("pypi", { publishedAtByVersion })).toMatchObject({
		packageVersion: "26.0.0",
		yearlyMajorVersionCount: 2,
	})
})

test("each major version of a Go module is a package of its own", async () => {
	const publishedAt = "2026-11-04"
	stubRegistries({
		go: {
			"example.com/kettle/v3": { publishedAtByVersion: { "v3.0.0": "2024-01-01", "v3.1.0": "2026-01-01" } },
			"example.com/kettle/v4": { publishedAtByVersion: { "v4.0.0": publishedAt } },
			"gopkg.in/kettle.v3": { publishedAtByVersion: { "v3.0.0": publishedAt } },
			"example.com/urn": { publishedAtByVersion: { "v1.0.0": "2020-01-01", "v2.0.0+incompatible": publishedAt } },
		},
	})
	const readPackageKeyAndVersion = async (packageName: string): Promise<string[]> => {
		const majorRelease = await findMajorRelease({ packageKey: `go:${packageName}`, packageName }, { now: NOW })
		return [majorRelease?.packageKey ?? "", majorRelease?.packageVersion ?? ""]
	}

	// gopkg.in writes the major version with a dot, and a module without a go.mod keeps its first path
	expect(await readPackageKeyAndVersion("example.com/kettle/v3")).toEqual(["go:example.com/kettle/v4", "v4.0.0"])
	expect(await readPackageKeyAndVersion("gopkg.in/kettle.v3")).toEqual(["go:gopkg.in/kettle.v3", "v3.0.0"])
	expect(await readPackageKeyAndVersion("example.com/urn")).toEqual(["go:example.com/urn", "v2.0.0"])
})

test("a Go version that the proxy lists and can't return is no release", async () => {
	// the go.mod of v3.0.0 named the path of version 1, and v3.0.1 corrected the path
	const publishedAtByVersion = { "v3.0.0": "2026-11-01", "v3.0.1": "2026-11-02" }
	stubRegistries(
		{
			go: {
				"example.com/kettle": { publishedAtByVersion: { "v1.0.0": "2023-05-01" } },
				"example.com/kettle/v3": { publishedAtByVersion },
			},
		},
		{
			toFailureResponse: (requestUrl) =>
				requestUrl.endsWith("/@v/v3.0.0.info") ? new Response("not found", { status: 404 }) : undefined,
		},
	)
	const packageName = "example.com/kettle/v3"
	const majorRelease = await findMajorRelease({ packageKey: `go:${packageName}`, packageName }, { now: NOW })
	expect(majorRelease).toMatchObject({ packageVersion: "v3.0.1", yearlyMajorVersionCount: 1 })
})

test("the Java and the Android release of a Maven package count as one version", async () => {
	const publishedAtByVersion = {
		"23.0": "2017-08-04",
		"33.4.0-android": "2024-12-16",
		"33.4.0-jre": "2024-12-16",
		"34.0.0-android": "2026-11-05",
		"34.0.0-jre": "2026-11-05",
	}
	expect(await findStubMajorRelease("maven", { publishedAtByVersion })).toMatchObject({ packageVersion: "34.0.0" })
})

test("a package that its registry doesn't know has no major version, and a registry that fails is an error", async () => {
	const packageUse = { packageKey: "composer:acme/kettle", packageName: "acme/kettle" }
	stubRegistries({})
	expect(await findMajorRelease(packageUse, { now: NOW })).toBeNull()

	// a registry that is down says nothing about the package
	stubRegistries({}, { toFailureResponse: () => new Response("unavailable", { status: 503 }) })
	await expect(findMajorRelease(packageUse, { now: NOW })).rejects.toThrow()
	const mavenPackageUse = { packageKey: "maven:com.acme:kettle", packageName: "com.acme:kettle" }
	await expect(findMajorRelease(mavenPackageUse, { now: NOW })).rejects.toThrow()
})

test("a package that its maker gave up has no major version", async () => {
	const publishedAtByVersion = { "1.0.0": "2025-01-01", "2.0.0": "2026-11-01" }
	expect(
		await findStubMajorRelease("npm", { publishedAtByVersion, withdrawnVersions: Object.keys(publishedAtByVersion) }),
	).toBeNull()
})
