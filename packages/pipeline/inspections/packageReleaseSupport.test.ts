import { expect, test } from "bun:test"
import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import { isLaterRelease } from "./packageReleaseSupport"

// the installed version, a release, and whether the release is a later one
test.each<[PackageEcosystem, string, string, boolean]>([
	["npm", "1.2.0", "1.10.0", true],
	["npm", "1.2.0", "1.2.0", false],
	["go", "v1.2.0", "v1.1.9", false],
	["pypi", "1.0", "1.0.post1", true],
	// a version that the rules cannot read is never later, and nothing is later than it
	["pypi", "1.0", "not-a-version", false],
	["pypi", "not-a-version", "1.0", false],
	// Maven writes a release with and without a qualifier
	["maven", "5.3.39.RELEASE", "6.0.0.Final", true],
	["maven", "6.0.0.Final", "6.0.0", false],
	["maven", "6.0.0", "6.1.0-RC1", false],
	// a release of another flavor is no upgrade, and a release with no flavor follows every flavor
	["maven", "33.4.0-jre", "33.5.0-jre", true],
	["maven", "33.4.0-jre", "33.5.0-android", false],
	["maven", "33.4.0", "33.5.0-jre", false],
	["maven", "2.0.0-incubating", "2.1.0", true],
	// Composer writes a release with and without a `v`
	["composer", "7.8.1", "v7.10.0", true],
	["composer", "v7.10.0", "7.10.0", false],
	["composer", "1.0.0", "2.0.0-RC1", false],
])("%s %s then %s", (ecosystem, installedPackageVersion, packageVersion, isLater) => {
	const releaseEvidence = { publishedAtByPackageVersion: {} }
	expect(isLaterRelease({ ecosystem, installedPackageVersion }, releaseEvidence, packageVersion)).toBe(isLater)
})

test("an installed commit compares its time with a release's publish time", () => {
	const installedPackageVersion = "v0.0.0-20260110093000-abcdef123456"
	const publishedAtByPackageVersion = {
		[installedPackageVersion]: "2026-01-10T09:30:00Z",
		"v1.0.0": "2025-06-01T00:00:00Z",
		"v1.1.0": "2026-02-01T00:00:00Z",
	}
	const isLater = (packageVersion: string): boolean =>
		isLaterRelease({ ecosystem: "go", installedPackageVersion }, { publishedAtByPackageVersion }, packageVersion)
	expect([isLater("v1.0.0"), isLater("v1.1.0")]).toEqual([false, true])
})
