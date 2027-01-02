import { afterEach, expect, type Mock, spyOn, test } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { readSkillTeamLanguage } from "./skillTeamLanguage"

// the fields that decide the language, recorded from npm and Maven Central on December 31, 2026
const NPM_MANIFEST_BY_PATH: Record<string, object> = {
	"zod/4.6.7": { name: "zod" },
	"pinia/4.1.1": {
		name: "pinia",
		peerDependencies: { typescript: ">=5.6.0", vue: "^3.5.34" },
		peerDependenciesMeta: { typescript: { optional: true } },
	},
	"@sveltejs/kit/3.7.1": { name: "@sveltejs/kit", peerDependencies: { svelte: "^5.48.0", vite: "^8.0.0" } },
	"svelte/5.64.0": { name: "svelte" },
	"@tanstack/react-start/1.170.3": { name: "@tanstack/react-start", peerDependencies: { react: ">=18.0.0" } },
	// a tool for every framework. its peers are optional
	"unplugin-icons/24.0.1": {
		name: "unplugin-icons",
		peerDependencies: { svelte: "^5.0.0", "@vue/compiler-sfc": "^3.0.2" },
		peerDependenciesMeta: { svelte: { optional: true }, "@vue/compiler-sfc": { optional: true } },
	},
	"two-frameworks/1.0.0": { name: "two-frameworks", dependencies: { react: "^19.0.0", vue: "^3.5.0" } },
}
const POM_TEXT_BY_PATH: Record<string, string> = {
	"com/fasterxml/jackson/core/jackson-databind/2.19.0": toPomText(["jackson-annotations", "jackson-core"]),
	"io/ktor/ktor-client-core-jvm/3.6.3": toPomText(["slf4j-api", "kotlinx-coroutines-core-jvm", "kotlin-stdlib"]),
	// a library with an optional dependency on coroutines
	"io/micrometer/micrometer-core/1.17.0": toPomText(
		["micrometer-commons"],
		"<dependency><artifactId>kotlinx-coroutines-core</artifactId><optional>true</optional></dependency>",
	),
}

let fetchPublicUrlSpy: ReturnType<typeof stubPackageRegistries>
afterEach(() => fetchPublicUrlSpy.mockRestore())

test("the registry record of a package decides its language", async () => {
	fetchPublicUrlSpy = stubPackageRegistries()
	const packageLanguages = await Promise.all(
		[
			["zod", "4.6.7"],
			["pinia", "4.1.1"],
			["@sveltejs/kit", "3.7.1"],
			["svelte", "5.64.0"],
			["@tanstack/react-start", "1.170.3"],
			["unplugin-icons", "24.0.1"],
			["two-frameworks", "1.0.0"],
			["maven:com.fasterxml.jackson.core:jackson-databind", "2.19.0"],
			["maven:io.ktor:ktor-client-core-jvm", "3.6.3"],
			["maven:io.micrometer:micrometer-core", "1.17.0"],
		].map(async ([packageKey = "", packageVersion = ""]) => [
			packageKey,
			await readSkillTeamLanguage({ packageKey, packageVersion }),
		]),
	)
	expect(Object.fromEntries(packageLanguages)).toEqual({
		zod: "typescript",
		pinia: "vue",
		"@sveltejs/kit": "svelte",
		svelte: "svelte",
		"@tanstack/react-start": "typescript",
		"unplugin-icons": "typescript",
		"two-frameworks": "typescript",
		"maven:com.fasterxml.jackson.core:jackson-databind": "java",
		"maven:io.ktor:ktor-client-core-jvm": "kotlin",
		"maven:io.micrometer:micrometer-core": "java",
	})
})

test("a name or a registry that says the language needs no request", async () => {
	fetchPublicUrlSpy = stubPackageRegistries()
	expect(
		await Promise.all(
			[
				"maven:androidx.core:core-ktx",
				"maven:org.jetbrains.kotlinx:kotlinx-datetime",
				"go:github.com/redis/go-redis/v9",
				"pypi:pillow",
				"cargo:serde",
				"nuget:polly",
				"composer:guzzlehttp/guzzle",
				"rubygems:rails",
				"swift:github.com/apple/swift-nio",
			].map((packageKey) => readSkillTeamLanguage({ packageKey, packageVersion: "1.0.0" })),
		),
	).toEqual(["kotlin", "kotlin", "go", "python", "rust", "csharp", "php", "ruby", "swift"])
	expect(fetchPublicUrlSpy).not.toHaveBeenCalled()
})

test("a package that the registry does not have throws an error", async () => {
	fetchPublicUrlSpy = stubPackageRegistries()
	await expect(readSkillTeamLanguage({ packageKey: "missing", packageVersion: "1.0.0" })).rejects.toThrow()
})

// return the recorded manifests and POMs, and a 404 for every other address
function stubPackageRegistries(): Mock<typeof publicFetch.fetchPublicUrl> {
	return spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) => {
		const { host, pathname } = new URL(url)
		const npmManifest = NPM_MANIFEST_BY_PATH[decodeURIComponent(pathname.slice(1))]
		if (host === "registry.npmjs.org" && npmManifest) {
			return Response.json(npmManifest)
		}
		// Maven Central names the version twice, in the folder and in the file
		const pomText = POM_TEXT_BY_PATH[pathname.replace("/maven2/", "").replace(/\/[^/]+\.pom$/, "")]
		return host === "repo1.maven.org" && pomText ? new Response(pomText) : new Response(null, { status: 404 })
	})
}

// create the text of a POM that needs the given artifacts
function toPomText(artifactIds: string[], otherDependenciesXml = ""): string {
	const dependenciesXml = artifactIds
		.map((artifactId) => `<dependency><artifactId>${artifactId}</artifactId></dependency>`)
		.join("")
	return `<project><dependencies>${dependenciesXml}${otherDependenciesXml}</dependencies></project>`
}
