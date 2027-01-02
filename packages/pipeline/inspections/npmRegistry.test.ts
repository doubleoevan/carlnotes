import { expect, spyOn, test } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { readNpmMetadata } from "./npmRegistry"

test("an old version that lists its engines by name leaves the package readable", async () => {
	const npmDocument = {
		"dist-tags": { latest: "4.18.1" },
		time: { "0.1.0": "2012-04-23T00:00:00Z", "4.18.1": "2026-04-01T00:00:00Z" },
		versions: { "0.1.0": { engines: ["node", "rhino"] }, "4.18.1": { engines: { node: ">=18" } } },
	}
	const fetchPublicUrlSpy = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async () =>
		Response.json(npmDocument),
	)

	// expect no engines for the version that lists only names
	try {
		const { versions } = await readNpmMetadata("old-kettle")
		expect(versions).toEqual({ "0.1.0": { engines: undefined }, "4.18.1": { engines: { node: ">=18" } } })
	} finally {
		fetchPublicUrlSpy.mockRestore()
	}
})
