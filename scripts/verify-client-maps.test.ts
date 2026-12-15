import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { verifyClientMaps } from "./verify-client-maps"

test("release maps resolve all four UUID variants and reject nonstandard debug IDs", () => {
	const fixtureDirectory = mkdtempSync(join(tmpdir(), "debug-ids-"))
	try {
		// pass the same identifiers through the verifier and the outgoing frame filter
		for (const debugIdVariant of ["8", "9", "a", "b"]) {
			const debugId = `aaec03b2-1dc8-4f29-${debugIdVariant}3f4-99c1649ea78e`
			const scriptFilename = `${debugId}.js`
			const sourceMap = {
				debug_id: debugId,
				file: scriptFilename,
				version: 3,
				names: [],
				sources: ["0011223344556677"],
				mappings: ";AAAA",
			}
			writeFileSync(join(fixtureDirectory, `${scriptFilename}.map`), JSON.stringify(sourceMap))
			writeFileSync(
				join(fixtureDirectory, scriptFilename),
				`//# debugId=${debugId}\n//# sourceMappingURL=${scriptFilename}.map\n`,
			)
		}

		// reject an ID with the wrong variant bits
		expect(verifyClientMaps(fixtureDirectory)).toBe(4)
		writeFileSync(join(fixtureDirectory, "aaec03b2-1dc8-4f29-c3f4-99c1649ea78e.js"), "")
		expect(() => verifyClientMaps(fixtureDirectory)).toThrow("Unexpected release artifact")
	} finally {
		rmSync(fixtureDirectory, { recursive: true, force: true })
	}
})

test("the release check rejects raw sources, missing positions, wrong references and unpaired maps", () => {
	const fixtureDirectory = mkdtempSync(join(tmpdir(), "client-maps-"))
	try {
		// build a minimal private map with one resolvable position
		const debugId = "aaec03b2-1dc8-4f29-83f4-99c1649ea78e"
		const scriptFilename = `${debugId}.js`
		const sourceMap = {
			debug_id: debugId,
			file: scriptFilename,
			version: 3,
			names: [],
			sources: ["0011223344556677"],
			mappings: ";AAAA",
		}
		const saveSourceMap = (mapContents: object): void =>
			writeFileSync(join(fixtureDirectory, `${scriptFilename}.map`), JSON.stringify(mapContents))

		// reject an orphan map and accept its matching reference
		saveSourceMap(sourceMap)
		expect(() => verifyClientMaps(fixtureDirectory)).toThrow()
		writeFileSync(
			join(fixtureDirectory, scriptFilename),
			`//# debugId=${debugId}\n//# sourceMappingURL=${scriptFilename}.map\n`,
		)
		expect(verifyClientMaps(fixtureDirectory)).toBe(1)

		// reject unsafe metadata and invalid mappings
		for (const invalidFields of [
			{ version: 1 },
			{ mappings: ";AAAA#private" },
			{ sourcesContent: ["private"] },
			{ names: ["private"] },
			{ sources: ["/private.ts"] },
			{ mappings: "" },
			{ file: "other.js" },
		]) {
			saveSourceMap({ ...sourceMap, ...invalidFields })
			expect(() => verifyClientMaps(fixtureDirectory)).toThrow()
		}

		// reject a release with an unmatched script even when other pairs resolve
		saveSourceMap(sourceMap)
		writeFileSync(join(fixtureDirectory, "aaec03b2-1dc8-4f29-83f4-99c1649ea78f.js"), "")
		expect(() => verifyClientMaps(fixtureDirectory)).toThrow("Missing release map")
	} finally {
		rmSync(fixtureDirectory, { recursive: true, force: true })
	}
})

test("the deployment build alone uploads verified maps using its mounted secret", () => {
	// check the caller and the deployment arguments before exercising the build step
	const dockerfileText = readFileSync("Dockerfile", "utf8")
	const secretMount = "RUN --mount=type=secret,id=SENTRY_AUTH_TOKEN,required=false "
	expect(dockerfileText).toContain("RUN bun run build:ui")
	expect(dockerfileText).toContain(secretMount)
	expect(dockerfileText.indexOf(secretMount)).toBeGreaterThan(dockerfileText.indexOf("RUN bun run build:ui"))
	expect(dockerfileText).not.toMatch(/^(?:ARG|ENV)\s+SENTRY_AUTH_TOKEN/m)

	// keep the real CLI and credentials unreachable even when testing the upload branch
	const uploadStep = dockerfileText.split(secretMount)[1]?.split("\n\n")[0] ?? ""
	const uploadScript = uploadStep.replaceAll("/run/secrets/SENTRY_AUTH_TOKEN", '"$SESSION_SECRET"')
	const fixtureDirectory = mkdtempSync(join(tmpdir(), "release-check-"))
	const secretPath = join(fixtureDirectory, "token")
	const runUploadStep = (environmentOverrides: Record<string, string> = {}): { exitCode: number; stdout: Buffer } =>
		Bun.spawnSync(
			[
				"/bin/sh",
				"-c",
				`
			cat() { /bin/cat "$1"; }
			bunx() {
				test "$SENTRY_AUTH_TOKEN" = fixture || exit 9
				echo "$@"
				return "$UPLOAD_STATUS"
			}
			${uploadScript}
		`,
			],
			{
				env: {
					PATH: fixtureDirectory,
					SESSION_SECRET: secretPath,
					VITE_DEPLOYMENT_ENVIRONMENT: "prd",
					VITE_SENTRY_DSN: "local",
					VITE_SENTRY_RELEASE: "abc1234",
					SENTRY_ORG: "fixture",
					SENTRY_PROJECT: "web",
					UPLOAD_STATUS: "0",
					...environmentOverrides,
				},
			},
		)

	try {
		// skip the uploader without a usable secret or production browser settings
		const missingTokenResult = runUploadStep()
		writeFileSync(secretPath, "\n")
		const blankTokenResult = runUploadStep()
		writeFileSync(secretPath, "fixture")
		for (const skippedUploadResult of [
			missingTokenResult,
			blankTokenResult,
			runUploadStep({ VITE_DEPLOYMENT_ENVIRONMENT: "dev" }),
			runUploadStep({ VITE_SENTRY_DSN: "" }),
		]) {
			expect(skippedUploadResult.exitCode).toBe(0)
			expect(skippedUploadResult.stdout.length).toBe(0)
		}

		// send only the private directory for this release and propagate a failed upload
		const configuredUploadResult = runUploadStep()
		expect(configuredUploadResult.exitCode).toBe(0)
		expect(configuredUploadResult.stdout.toString()).toContain(
			"sourcemaps upload --no-rewrite --release abc1234 logs/client-maps/abc1234",
		)
		expect(runUploadStep({ SENTRY_PROJECT: "" }).exitCode).not.toBe(0)
		expect(runUploadStep({ UPLOAD_STATUS: "7" }).exitCode).toBe(7)
	} finally {
		rmSync(fixtureDirectory, { recursive: true, force: true })
	}
})

test("the browser sample rate and deployment destination have separate example settings", () => {
	// keep the upload credential out of application settings
	const exampleEnvironment = readFileSync(".env.example", "utf8")
	expect(exampleEnvironment).toMatch(/^VITE_SENTRY_TRACES_SAMPLE_RATE=0\.1$/m)
	expect(exampleEnvironment).toMatch(/^SENTRY_ORG=$/m)
	expect(exampleEnvironment).toMatch(/^SENTRY_PROJECT=$/m)
	expect(exampleEnvironment).not.toMatch(/^SENTRY_AUTH_TOKEN=/m)
})
