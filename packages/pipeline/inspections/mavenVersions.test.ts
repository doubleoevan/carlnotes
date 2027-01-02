import { expect, test } from "bun:test"
import {
	compareMavenVersions,
	isStableMavenVersion,
	listFlavorReleases,
	removeMavenFlavor,
	toMavenFlavor,
	toNewestMavenFlavor,
} from "./mavenVersions"

// the examples of Maven's own documentation of its version order, each row from the earliest version to the latest
test.each([
	[["1", "1.1"]],
	[["1-snapshot", "1", "1-sp"]],
	[["1-foo2", "1-foo10"]],
	[["1-foo", "1-1", "1.1"]],
	[["1-sp-1", "1-ga-1"]],
	[["1-ga.1", "1-sp.1"]],
])("Maven's documented order %j", (orderedVersions) => {
	expect(orderedVersions.toReversed().sort(compareMavenVersions)).toEqual(orderedVersions)
})

test.each([
	["1.foo", "1-foo"],
	["1.ga", "1"],
	["1-final", "1.0"],
	["1-0", "1"],
	["1-a1", "1-alpha-1"],
	["1.0.0-foo.0.0", "1-foo"],
	["5.3.39.RELEASE", "5.3.39"],
	["6.0.0.Final", "6.0.0"],
	["6.0.0.CR1", "6.0.0-rc1"],
])("%s equals %s", (firstVersion, secondVersion) => {
	expect(compareMavenVersions(firstVersion, secondVersion)).toBe(0)
	expect(compareMavenVersions(secondVersion, firstVersion)).toBe(0)
})

test("pre-releases come before their release and numbers have their own order", () => {
	const orderedVersions = [
		"2.0.0",
		"6.1.0-alpha1",
		"6.1.0-beta-2",
		"6.1.0-M2",
		"6.1.0-RC1",
		"6.1.0-RC10",
		"6.1.0-SNAPSHOT",
		"6.1.0",
		"6.1.0.SP1",
		"6.2.0",
		"6.10.0",
		"33.4.0-jre",
		"33.4.1-jre",
		"20231013",
	]
	expect(orderedVersions.toReversed().sort(compareMavenVersions)).toEqual(orderedVersions)
})

test("a version is unstable only if a qualifier says so", () => {
	for (const mavenVersion of [
		"5.3.39.RELEASE",
		"6.0.0.Final",
		"3.0.0.GA",
		"5.0.0.SP1",
		"33.4.0-jre",
		"2.19.0",
		"20231013",
	]) {
		expect([mavenVersion, isStableMavenVersion(mavenVersion)]).toEqual([mavenVersion, true])
	}
	for (const mavenVersion of [
		"6.1.0-RC1",
		"6.1.0-M2",
		"7.0.0.CR1",
		"5.0.0.Alpha2",
		"2.0.0-Beta1",
		"2.10.0.pr1",
		"1.0b2",
		"22-ea+1",
		"1.0.0-preview.1",
		"2.0.0.BUILD-SNAPSHOT",
		"1.9.0-dev-7650",
	]) {
		expect([mavenVersion, isStableMavenVersion(mavenVersion)]).toEqual([mavenVersion, false])
	}
})

test("a flavor is the qualifier that names neither a pre-release nor a release", () => {
	const flavorByVersion = {
		"33.4.0-jre": "jre",
		"33.4.0-android": "android",
		"12.2.0.jre11": "jre11",
		"1.7.3-native-mt": "native-mt",
		"4.1.0.Final-redhat-00001": "redhat-00001",
		"33.5.0-rc1-jre": "jre",
		"v3-rev20240914-2.0.0": "v3",
		"5.13.3.202401111512-r": "r",
		"9.4.44.v20210927": "",
		v20230802: "",
		"20040102.233541": "date",
		"6.0.0.Final": "",
		"5.3.39.RELEASE": "",
		"5.0.0.SP1": "",
		"2.0.0-M3": "",
		"2.19.0": "",
	}
	for (const [mavenVersion, mavenFlavor] of Object.entries(flavorByVersion)) {
		expect([mavenVersion, toMavenFlavor(mavenVersion)]).toEqual([mavenVersion, mavenFlavor])
	}
})

test.each<[string, string[], string]>([
	["guava", ["23.0", "33.4.0-android", "33.4.0-jre", "33.5.0-rc1-jre"], "jre"],
	["mssql-jdbc", ["13.2.1.jre8", "13.4.0.jre11", "13.4.0.jre8"], "jre11"],
	["kotlinx-datetime", ["0.8.0", "0.9.1", "0.9.1-0.6.x-compat"], ""],
	["commons-io", ["2.22.0", "20030203.000550"], ""],
	["a package whose plain releases ended", ["1.2", "1.20-jre"], "jre"],
	["a package whose plain releases ended one number earlier", ["9.4", "9.4.1.jre8"], "jre8"],
	["a package with a preview alone", ["1.0.0-alpha1"], ""],
])("the newest release of %s decides the flavor", (_packageName, listedVersions, mavenFlavor) => {
	expect(toNewestMavenFlavor(listedVersions)).toBe(mavenFlavor)
})

test("a version loses its flavor and nothing else", () => {
	const mavenVersions = ["34.0.0-jre", "13.4.0.jre11", "6.0.0.Final", "2.19.0", "5.13.3.202401111512-r"]
	expect(mavenVersions.map(removeMavenFlavor)).toEqual([
		"34.0.0",
		"13.4.0",
		"6.0.0.Final",
		"2.19.0",
		"5.13.3.202401111512",
	])
})

test("only a stable release of the installed flavor or of none follows a version", () => {
	const guavaVersions = ["33.4.0-android", "33.4.0-jre", "33.5.0-android", "33.5.0-jre", "33.6.0-rc1-jre"]
	expect(listFlavorReleases(guavaVersions, "33.4.0-jre")).toEqual(["33.4.0-jre", "33.5.0-jre"])
	// a date sorts above every numbered release and follows only another date
	expect(listFlavorReleases(["3.2.1", "3.2.2", "20040616"], "3.2.1")).toEqual(["3.2.1", "3.2.2"])
	expect(listFlavorReleases(["20231013", "20240303"], "20231013")).toEqual(["20231013", "20240303"])
})
