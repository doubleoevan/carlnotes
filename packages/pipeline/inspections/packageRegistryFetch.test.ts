// check that the fetch that every registry shares reads a document again after its connection breaks halfway, and which
// failures mean that the registry is down
import { afterEach, expect, mock, test } from "bun:test"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { runWithoutBackoff } from "./goModuleTestFixtures"
import { isRegistryOutage, PackageRegistryError, readRegistryDocument } from "./packageRegistryFetch"
import { stubCratesIo } from "./rustPackageTestFixtures"

afterEach(() => {
	mock.restore()
})

const readKettleDocument = (): Promise<unknown> =>
	runWithoutBackoff(() =>
		readRegistryDocument({
			documentUrl: "https://crates.io/api/v1/crates/kettle",
			parseDocument: (documentText) => JSON.parse(documentText),
			maxBytes: 1_000,
		}),
	)

// a response that loses its connection after the first part of its document
const toBrokenResponse = (): Response =>
	new Response(
		new ReadableStream({
			pull(controller) {
				controller.enqueue(new TextEncoder().encode('{"name":'))
				controller.error(Object.assign(new Error("connection lost"), { code: "ECONNRESET" }))
			},
		}),
	)

test("a document whose connection breaks halfway is read again from its start", async () => {
	const registryRequests = stubCratesIo(toBrokenResponse, () => Response.json({ name: "kettle" }))
	expect(await readKettleDocument()).toEqual({ name: "kettle" })
	expect(registryRequests).toHaveLength(2)
})

test("a document that breaks on every try fails after the shared retries with a transient error", async () => {
	const registryRequests = stubCratesIo(toBrokenResponse)
	const thrownError = await readKettleDocument().catch((error: unknown) => error)
	expect(isTransientDependency(thrownError, "registry")).toBe(true)
	expect(registryRequests).toHaveLength(5)
})

test("a response about one package is no outage of its registry", async () => {
	for (const status of [404, 429]) {
		expect(isRegistryOutage(new PackageRegistryError(status))).toBe(false)
	}

	// a server error and a lost connection say nothing about the package
	stubCratesIo(toBrokenResponse)
	expect(isRegistryOutage(await readKettleDocument().catch((error: unknown) => error))).toBe(true)
	expect(isRegistryOutage(Object.assign(new Error("unavailable"), { status: 503 }))).toBe(true)
	expect(isRegistryOutage(new SyntaxError("Unexpected end of JSON input"))).toBe(false)
})
