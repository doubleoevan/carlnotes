import { expect, test } from "bun:test"
import { assertNoProtectedMarkers, requireDisposableStores } from "./storageCanary"

test("the storage encryption test refuses a different database, proxy or configured bucket", () => {
	const disposableStoreSettings = {
		DATABASE_URL: "postgresql://postgres:5432/carlnotes_encryption_canary?sslmode=disable",
		DATABASE_WS_PROXY: "127.0.0.1:25487/v1",
		REDIS_URL: "redis://127.0.0.1:25489",
	}
	requireDisposableStores(disposableStoreSettings)
	for (const unsafeStoreOverride of [
		{ DATABASE_URL: "postgresql://postgres:5432/dev" },
		{ DATABASE_WS_PROXY: "shared" },
		{ REDIS_URL: "redis://shared" },
		{ S3_ENDPOINT: "https://shared.invalid" },
		{ S3_BUCKET: "production" },
	]) {
		expect(() => requireDisposableStores({ ...disposableStoreSettings, ...unsafeStoreOverride })).toThrow("isolated")
	}
})

test("the storage canary fails closed and reports only the failing location", () => {
	const protectedTextMarker = crypto.randomUUID()
	for (const invalidStorageSample of [undefined, "", protectedTextMarker, Buffer.from(protectedTextMarker)]) {
		expect(() =>
			assertNoProtectedMarkers({
				checkLocation: "test",
				observedContent: invalidStorageSample,
				forbiddenMarkers: [protectedTextMarker],
			}),
		).toThrow(new Error("Storage canary failed at test"))
	}
	assertNoProtectedMarkers({ checkLocation: "test", observedContent: "clean", forbiddenMarkers: [protectedTextMarker] })
})
