import { expect, test } from "bun:test"
import {
	compareComposerVersions,
	isComposerBranch,
	isStableComposerVersion,
	satisfiesComposerConstraint,
	toCaretConstraint,
	toExactComposerVersion,
	toLowestComposerVersion,
} from "./composerVersions"

test("Composer's order: dev, alpha, beta, RC, the release and then its patches", () => {
	const orderedVersions = [
		"0.9.12",
		"7.4.0-dev",
		"7.4.0-alpha2",
		"7.4.0-beta1-dev",
		"7.4.0-beta1",
		"7.4.0-b2",
		"7.4.0-RC1",
		"7.4.0-RC10",
		"v7.4.0",
		"7.4.0-p1",
		"7.4.0-patch2",
		"7.4.0.1",
		"7.4.1-RC1",
		"7.10.0",
		"7.x-dev",
		"8.0.0-beta2",
		"8.0.0",
		"20190314",
	]
	expect(orderedVersions.toReversed().sort(compareComposerVersions)).toEqual(orderedVersions)
})

test.each([
	["v1.2.0", "1.2"],
	["1.0.0-stable", "1.0.0.0"],
	["2.0.0RC3", "2.0.0-rc.3"],
	["1.4.2+build5", "1.4.2"],
])("%s equals %s", (firstVersion, secondVersion) => {
	expect(compareComposerVersions(firstVersion, secondVersion)).toBe(0)
	expect(compareComposerVersions(secondVersion, firstVersion)).toBe(0)
})

test("a named branch has no place among the releases", () => {
	expect(compareComposerVersions("dev-main", "1.0.0")).toBeNaN()
	expect(compareComposerVersions("1.0.0", "main")).toBeNaN()
})

test("only a release and its patches are stable", () => {
	const listedVersions = [
		"v7.4.0",
		"7.4.1-RC1",
		"7.4.0.1",
		"7.4.0-p1",
		"8.0.0-beta2",
		"8.0.x-dev",
		"dev-main",
		"8.0-dev",
	]
	expect(listedVersions.filter(isStableComposerVersion).sort(compareComposerVersions)).toEqual([
		"v7.4.0",
		"7.4.0-p1",
		"7.4.0.1",
	])
	expect(listedVersions.filter(isComposerBranch)).toEqual(["8.0.x-dev", "dev-main"])
})

// each row lists versions that Composer's own library allows and versions that it refuses
test.each([
	["^1.2.3", ["1.2.3", "1.9.9", "1.2.3-p1"], ["1.2.2", "2.0.0", "2.0.0-alpha1"]],
	["^0.3.1", ["0.3.1", "0.3.9"], ["0.3.0", "0.4.0"]],
	["^0.0.3", ["0.0.3", "0.0.3.1"], ["0.0.4"]],
	["^0", ["0.9.0"], ["1.0.0"]],
	["~1.2", ["1.2.0", "1.9.0"], ["1.1.9", "2.0.0"]],
	["~1.2.3", ["1.2.3", "1.2.9"], ["1.3.0"]],
	["~1", ["1.9.0"], ["2.0.0"]],
	["1.2.*", ["1.2.0", "1.2.9"], ["1.3.0", "1.1.0"]],
	["*", ["0.1", "9.0.0", "1.0-dev"], []],
	["@dev", ["0.1", "9.0.0"], []],
	["7.8.1", ["7.8.1", "v7.8.1", "7.8.1.0"], ["7.8.2", "7.8.1-p1"]],
	["^11.0 || ^12.0", ["11.4.0", "12.1.0"], ["10.9.0", "13.0.0"]],
	["^7.4|^8.0", ["7.4.33", "8.4.0"], ["7.3.0", "9.0.0"]],
	[">=8.1 <8.5", ["8.1.0", "8.4.20"], ["8.0.30", "8.5.0", "8.5.0-RC1"]],
	[">= 8.1, < 8.5", ["8.1.0", "8.4.20"], ["8.0.30", "8.5.0"]],
	["1.0 - 2.0", ["1.0.0", "2.0.9"], ["0.9.0", "2.1.0"]],
	["1.0 - 2.0.0", ["1.0.0", "2.0.0"], ["2.0.1"]],
	["1.0 - 2.0, !=1.5", ["1.4.0", "1.5.1"], ["1.5.0"]],
	["^2.0@beta", ["2.0.0", "2.4.0", "2.1.0-beta1"], ["3.0.0"]],
	[">2.0@beta", ["2.0.0"], ["2.0.0-beta"]],
	["<>1.5", ["1.4.0", "1.5.1"], ["1.5.0"]],
	["dev-main || ^2.0", ["2.4.0"], ["1.0.0"]],
	["dev-main as 1.0.x-dev", [], ["1.0.0", "1.0.5"]],
	[">=2.x-dev", ["3.0.0"], ["2.9.0"]],
])("%s allows %j and refuses %j", (versionConstraint, allowedVersions, refusedVersions) => {
	for (const allowedVersion of allowedVersions) {
		expect([allowedVersion, satisfiesComposerConstraint(allowedVersion, versionConstraint)]).toEqual([
			allowedVersion,
			true,
		])
	}
	for (const refusedVersion of refusedVersions) {
		expect([refusedVersion, satisfiesComposerConstraint(refusedVersion, versionConstraint)]).toEqual([
			refusedVersion,
			false,
		])
	}
})

test.each(["", "self.version", "^", "~>1.2", "1.2.3.4.5", "^1.0 ||", "latest", "1..2"])(
	"%j is no constraint that can be read",
	(versionConstraint) => {
		expect(satisfiesComposerConstraint("1.0.0", versionConstraint)).toBeUndefined()
		expect(toLowestComposerVersion(versionConstraint)).toBeUndefined()
		expect(toExactComposerVersion(versionConstraint)).toBeUndefined()
	},
)

test.each([
	["^8.2", "8.2"],
	["^8.4 || ^8.2", "8.2"],
	[">=8.1 <8.5", "8.1"],
	["8.2.10", "8.2.10"],
	["8.3.*", "8.3"],
	["7.4 - 8.4", "7.4"],
	["<8.0", undefined],
	["^8.2 || *", undefined],
])("the lowest version of %s is %s", (versionConstraint, lowestVersion) => {
	expect(toLowestComposerVersion(versionConstraint)).toBe(lowestVersion)
})

test("only a constraint of one version is exact", () => {
	expect(["7.8.1", "=v7.8.1", "== 7.8"].map(toExactComposerVersion)).toEqual(["7.8.1", "v7.8.1", "7.8"])
	for (const versionConstraint of ["^7.8.1", "7.8.*", ">=7.8.1", "7.8.1 || 7.9.0", "7.8.1 || dev-main", "dev-main"]) {
		expect([versionConstraint, toExactComposerVersion(versionConstraint)]).toEqual([versionConstraint, undefined])
	}
})

test("a new constraint has the form that Composer writes", () => {
	expect(["v8.1.3", "8.0.0", "0.4.2", "1.2.3.4"].map(toCaretConstraint)).toEqual(["^8.1", "^8.0", "^0.4.2", "^1.2"])
})

test("a version made to be slow takes no time", () => {
	const startedAt = performance.now()
	for (const hostilePart of ["0", ".0", "-1", "+x", " ", ".x-dev"]) {
		const hostileVersion = `1.0${hostilePart.repeat(1_000_000 / hostilePart.length)}`

		// compare it a hundred times, as a sort does
		for (let i = 0; i < 100; i++) {
			expect(compareComposerVersions(hostileVersion, "1.0.0")).toBeNaN()
		}
		expect(satisfiesComposerConstraint(hostileVersion, "^1.0")).toBeUndefined()
	}
	expect(performance.now() - startedAt).toBeLessThan(500)
})

test("a constraint made to be slow takes no time", () => {
	const startedAt = performance.now()
	expect(satisfiesComposerConstraint("1.0.0", "^1.0 || ".repeat(12_500))).toBeUndefined()
	for (const hostilePart of [" ", " - ", "1.", ",", "|", "^", "1-", "x.", "@dev", "#"]) {
		// read a constraint just under the length limit in full
		satisfiesComposerConstraint("1.0.0", hostilePart.repeat(999 / hostilePart.length))
	}
	expect(performance.now() - startedAt).toBeLessThan(500)
})
