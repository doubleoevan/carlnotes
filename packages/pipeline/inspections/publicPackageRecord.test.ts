// check what the record of a registry's public packages keeps
import { expect, test } from "bun:test"
import { createPublicPackageRecord } from "./publicPackageRecord"

test("two reads of one package put the versions of both on record", () => {
	const { recordVersions, hasVersion, hasName, clearRecord } = createPublicPackageRecord()
	recordVersions("kettle", new Map([["1.0.0", "first hash"]]))
	recordVersions("kettle", new Map([["2.0.0", "second hash"]]))
	const isRecordedVersion = (packageVersion: string, lockedHash: string): boolean =>
		hasVersion({ packageName: "kettle", packageVersion, lockedHash })
	expect(isRecordedVersion("1.0.0", "first hash")).toBe(true)
	expect(isRecordedVersion("2.0.0", "second hash")).toBe(true)

	// another build of a version, a version with no hash and another version have no proof
	expect(isRecordedVersion("2.0.0", "first hash")).toBe(false)
	expect(isRecordedVersion("2.0.0", "")).toBe(false)
	expect(isRecordedVersion("3.0.0", "")).toBe(false)
	recordVersions("kettle", new Map([["4.0.0", ""]]))
	expect(isRecordedVersion("4.0.0", "")).toBe(false)

	// clear it again
	expect(hasName("kettle")).toBe(true)
	clearRecord()
	expect(hasName("kettle")).toBe(false)
})

test("a full record drops the package that was read the longest ago", () => {
	const { recordVersions, hasName } = createPublicPackageRecord(2)
	for (const packageName of ["kettle", "samovar", "kettle", "teapot"]) {
		recordVersions(packageName, new Map([["1.0.0", "hash"]]))
	}
	expect(["kettle", "samovar", "teapot"].map(hasName)).toEqual([true, false, true])
})
