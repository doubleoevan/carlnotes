import { readdirSync, readFileSync } from "node:fs"
import { SourceMap } from "node:module"
import { join } from "node:path"
import { isBrowserDebugId, safeReport } from "@carlnotes/contracts/telemetryPrivacy"

// decode an actual generated position in each nonempty map before permitting a release
export function verifyClientMaps(artifactDirectory: string): number {
	// inventory the private release artifacts
	let verifiedMapCount = 0
	const artifactNames = new Set(readdirSync(artifactDirectory))
	for (const artifactName of artifactNames) {
		const debugId = toArtifactDebugId(artifactName)

		// require a map for every script reference
		if (!artifactName.endsWith(".map")) {
			if (!artifactNames.has(`${artifactName}.map`)) {
				throw Error("Missing release map")
			}
			continue
		}

		// read each map with the reference named by its debug ID
		const sourceMap = JSON.parse(readFileSync(join(artifactDirectory, artifactName), "utf8"))
		const scriptReference = readFileSync(join(artifactDirectory, `${debugId}.js`), "utf8")

		// verify the pairing and source map encoding
		if (
			scriptReference !== `//# debugId=${debugId}\n//# sourceMappingURL=${debugId}.js.map\n` ||
			sourceMap.version !== 3 ||
			!/^[a-zA-Z0-9+/,;]*$/.test(sourceMap.mappings) ||
			sourceMap.file !== `${debugId}.js` ||
			sourceMap.debug_id !== debugId ||
			// allow only opaque sources, empty names and position data
			Object.keys(sourceMap).some(
				(sourceMapKey) => !["version", "file", "debug_id", "sources", "names", "mappings"].includes(sourceMapKey),
			) ||
			sourceMap.names.some((sourceMapName: string) => sourceMapName !== "") ||
			sourceMap.sources.some((sourceIdentifier: string) => !/^[a-f0-9]{16}$/.test(sourceIdentifier))
		) {
			throw Error("Unsafe release artifact")
		}

		// skip empty chunks without any generated positions
		if (!sourceMap.sources.length && !sourceMap.mappings.replaceAll(";", "")) {
			continue
		}

		// count only maps with a verified frame
		checkSourcePosition(sourceMap, debugId)
		verifiedMapCount++
	}

	// reject a release with no usable maps
	if (!verifiedMapCount) {
		throw Error("No release maps")
	}
	return verifiedMapCount
}

if (import.meta.main && Bun.env.VITE_DEPLOYMENT_ENVIRONMENT === "prd" && Bun.env.VITE_SENTRY_DSN) {
	const sentryRelease = Bun.env.VITE_SENTRY_RELEASE
	if (!sentryRelease || !/^[a-f0-9]{7,40}$/.test(sentryRelease)) {
		throw Error("Missing release SHA")
	}
	console.log("Verified private browser maps", verifyClientMaps(join("logs/client-maps", sentryRelease)))
}

function checkSourcePosition(sourceMap: ConstructorParameters<typeof SourceMap>[0], debugId: string): void {
	// decode the generated positions once per map
	const decodedMap = new SourceMap(sourceMap)
	const generatedLineCount = sourceMap.mappings.split(";").length

	// find a mapped position on a generated line
	for (let generatedLine = 0; generatedLine < generatedLineCount; generatedLine++) {
		const sourcePosition = decodedMap.findEntry(generatedLine, 0x7fffffff)
		if (
			"originalSource" in sourcePosition &&
			sourceMap.sources.includes(sourcePosition.originalSource) &&
			sourcePosition.originalLine >= 0 &&
			sourcePosition.originalColumn >= 0
		) {
			// pass a synthetic frame through the production redactor and resolve its release reference
			const fixtureScriptUrl = "https://carlnotes.com/assets/local-fixture.js"
			const redactedEvent = safeReport({
				debug_meta: { images: [{ type: "sourcemap", debug_id: debugId, code_file: fixtureScriptUrl }] },
				exception: {
					values: [
						{
							stacktrace: {
								frames: [
									{
										filename: fixtureScriptUrl,
										lineno: sourcePosition.generatedLine + 1,
										colno: sourcePosition.generatedColumn + 1,
									},
								],
							},
						},
					],
				},
			})

			// check that the redacted frame still names the correct release artifact
			const redactedFrame = redactedEvent.exception.values[0]?.stacktrace.frames[0]
			if (!redactedFrame || redactedFrame.filename !== sourceMap.file) {
				throw Error("Release frame lost its debug ID")
			}

			// resolve the browser coordinates back to the original module and position
			const resolvedPosition = decodedMap.findEntry(redactedFrame.lineno - 1, redactedFrame.colno - 1)
			if (
				!("originalSource" in resolvedPosition) ||
				resolvedPosition.originalSource !== sourcePosition.originalSource ||
				resolvedPosition.originalLine !== sourcePosition.originalLine ||
				resolvedPosition.originalColumn !== sourcePosition.originalColumn
			) {
				// fail verification if redaction changes the resolved source position
				throw Error("Release frame failed to resolve")
			}

			// stop once a position survives the round trip
			return
		}
	}

	// reject a nonempty map with no usable position
	throw Error("Unresolved release map")
}

function toArtifactDebugId(artifactName: string): string {
	// apply the same debug ID check at build time and during error reporting
	const debugId = /^(.+)\.js(?:\.map)?$/.exec(artifactName)?.[1] ?? ""
	if (!isBrowserDebugId(debugId)) {
		throw Error("Unexpected release artifact")
	}
	return debugId
}
