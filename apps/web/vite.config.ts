import { createHash } from "node:crypto"
import { mkdirSync, readdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import type { Plugin } from "vite"
import { defineConfig } from "vite"
import { voiceActivityAssetsPlugin } from "./voiceActivityAssetsPlugin"

// the Hono dev server's origin, which the proxy below forwards to
const API_ORIGIN = process.env.API_ORIGIN || "http://localhost:3000"

// enable release maps only for the production browser build
const shouldGeneratePrivateMaps =
	process.env.VITE_DEPLOYMENT_ENVIRONMENT === "prd" && Boolean(process.env.VITE_SENTRY_DSN)

function privateClientSourceMaps(): Plugin {
	// validate the release before choosing a private output directory
	const sentryRelease = process.env.VITE_SENTRY_RELEASE
	if (!sentryRelease || !/^[a-f0-9]{7,40}$/.test(sentryRelease)) {
		throw Error("Missing release SHA")
	}
	const privateMapDirectory = path.resolve("../../logs/client-maps", sentryRelease)
	return {
		name: "private-client-maps",
		applyToEnvironment: (buildEnvironment) => buildEnvironment.name === "client",
		enforce: "post",
		outputOptions(bundleOptions): typeof bundleOptions {
			// add the ID before hashing and mapping so all generated positions include the banner
			bundleOptions.banner = (scriptChunk) => {
				const chunkHash = createHash("sha256")
					.update(JSON.stringify([sentryRelease, scriptChunk.fileName, scriptChunk.moduleIds]))
					.digest("hex")
				const debugId = `${chunkHash.slice(0, 8)}-${chunkHash.slice(8, 12)}-4${chunkHash.slice(13, 16)}-8${chunkHash.slice(17, 20)}-${chunkHash.slice(20, 32)}`
				return `try{const s=new Error().stack;if(s)(globalThis._sentryDebugIds??={})[s]="${debugId}"}catch{}\n//# debugId=${debugId}\n`
			}
			return bundleOptions
		},
		generateBundle(_, clientBundle): void {
			mkdirSync(privateMapDirectory, { recursive: true })
			for (const [assetName, bundleAsset] of Object.entries(clientBundle)) {
				if (bundleAsset.type !== "asset" || !assetName.endsWith(".js.map")) {
					continue
				}

				// pair each map with the browser script that produced it
				const clientScript = clientBundle[assetName.slice(0, -4)]
				// match the UUID independently of the minifier’s choice of quotes
				const debugId =
					clientScript?.type === "chunk"
						? clientScript.code.match(/([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})/)?.[1]
						: undefined

				// reject a map without a corresponding browser debug ID
				if (!debugId) {
					throw Error("Missing browser debug ID")
				}

				// replace the source paths with opaque identifiers
				const sourceMap = JSON.parse(String(bundleAsset.source))
				const opaqueSources = sourceMap.sources.map((sourcePath: string) =>
					createHash("sha256").update(sourcePath).digest("hex").slice(0, 16),
				)
				const opaqueScriptName = `${debugId}.js`
				const privateSourceMap = {
					version: 3,
					file: opaqueScriptName,
					debug_id: debugId,
					sources: opaqueSources,
					names: sourceMap.names.map(() => ""),
					mappings: sourceMap.mappings,
				}
				writeFileSync(path.join(privateMapDirectory, `${opaqueScriptName}.map`), JSON.stringify(privateSourceMap))

				// pair Sentry maps with private references that omit the application code
				writeFileSync(
					path.join(privateMapDirectory, opaqueScriptName),
					`//# debugId=${debugId}\n//# sourceMappingURL=${opaqueScriptName}.map\n`,
				)
				delete clientBundle[assetName]
			}
		},
		writeBundle(bundleOptions): void {
			if (
				bundleOptions.dir &&
				readdirSync(bundleOptions.dir, { recursive: true, encoding: "utf8" }).some((outputFile) =>
					outputFile.endsWith(".map"),
				)
			) {
				throw Error("Unexpected public source map")
			}
		},
	}
}
export default defineConfig(({ mode: buildMode }) =>
	buildMode === "documents"
		? {
				build: {
					outDir: "dist/client",
					emptyOutDir: false,
					write: shouldGeneratePrivateMaps || Boolean(process.env.VITE_POSTHOG_KEY),
					sourcemap: shouldGeneratePrivateMaps ? "hidden" : false,
					rolldownOptions: {
						input: path.resolve("src/lib/documentVisits.ts"),
						output: { entryFileNames: "document-visits.js" },
					},
				},
				plugins: shouldGeneratePrivateMaps ? [privateClientSourceMaps()] : [],
			}
		: {
				environments: { client: { build: { sourcemap: shouldGeneratePrivateMaps ? "hidden" : false } } },

				// generate the route tree before React and serve the podcast question detector assets
				plugins: [
					tanstackStart(),
					react(),
					tailwindcss(),
					voiceActivityAssetsPlugin(),
					...(shouldGeneratePrivateMaps ? [privateClientSourceMaps()] : []),
				],
				resolve: {
					// resolve app imports through the source alias and workspace packages by name
					alias: { "@": path.resolve(__dirname, "./src") },

					// share one copy of React to keep hooks on the same runtime
					dedupe: ["react", "react-dom"],
				},

				// proxy API and document requests through the preview server to preserve a single origin
				server: {
					host: true,
					proxy: {
						"/api": API_ORIGIN,
						"/badge/": API_ORIGIN,

						// route MCP requests to the API and leave the consent page in the UI
						"^/mcp(/t/|\\?|$)": API_ORIGIN,
						"/.well-known": API_ORIGIN,
						"/docs": API_ORIGIN,
						"/nightshift": API_ORIGIN,
						"/blog": API_ORIGIN,
						"/releases": API_ORIGIN,
						"/changelog": API_ORIGIN,
						"/pricing": API_ORIGIN,
						"/sitemap.xml": API_ORIGIN,
						"/sitemaps/": API_ORIGIN,
						"/feed.xml": API_ORIGIN,
						"/llms.txt": API_ORIGIN,
						"/llms-full.txt": API_ORIGIN,
						"/indexnow.txt": API_ORIGIN,

						// proxy the topic feed and keep other topic pages in the UI
						"^/topics/[^/]+/feed\\.xml": API_ORIGIN,
					},
				},
			},
)
