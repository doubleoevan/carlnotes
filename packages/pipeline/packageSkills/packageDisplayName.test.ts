// checks that a package has the spelling of its maker's READMEs and release notes, or else the registry's spelling
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as releaseNotesPage from "../majorReleases/readReleaseNotesPage"
import { readPackageDisplayName, toPackageDisplayName } from "./packageDisplayName"
import type { SkillPackageMetadata } from "./skillPackageReleases"

afterEach(() => {
	mock.restore()
})

test.each([
	// the spelling with the most uses. code, tags and addresses do not count
	[
		"eslint",
		"ESLint finds problems. Install `eslint`. eslint runs in CI. [ESLint docs](https://eslint.org/eslint)",
		"ESLint",
	],
	[
		"typescript",
		"```\nimport typescript, typescript, typescript\n```\n<img alt='typescript'> TypeScript",
		"TypeScript",
	],
	["drizzle-orm", "drizzle-orm\ndrizzle-orm\ndrizzle-orm\nDrizzle ORM is a headless ORM", "Drizzle ORM"],
	["huggingface-hub", "The huggingface_hub library", "huggingface_hub"],
	// a maker who writes the name in lower case also starts sentences with the name
	["lint-staged", `${"use lint-staged here. ".repeat(9)}Lint-staged runs tasks. Lint-staged is fast.`, "lint-staged"],
	// the texts have the name only inside longer names and addresses
	["vite", "vite-plugin-vue, @vitejs/vite, vite.config.ts and vitejs", "vite"],
	["zod", "", "zod"],
])("%s is written the way its maker writes it", (packageName, makerText, displayName) => {
	expect(toPackageDisplayName(packageName, [makerText])).toBe(displayName)
})

test.each([
	// the scope or the vendor in front of a generic name
	["@babel/core", "Babel is a JavaScript compiler. Babel Core", "Babel"],
	["laravel/framework", "Laravel is a web application framework. The Framework", "Laravel"],
	["go.temporal.io/sdk", "Temporal is a workflow engine", "Temporal"],
	["org.apache.kafka:clients", "Apache Kafka clients", "Kafka clients"],
	["@angular/core", "", "angular"],
	["@temporalio/worker", "Part of the Temporal TypeScript SDK", "temporalio"],
	// the scope and the name together, if the maker writes both together
	["@tanstack/ai", "TanStack AI is a toolkit for AI. AI, AI and AI", "TanStack AI"],
	["github.com/prometheus/client_golang", "prometheus-client_golang is client_golang", "client_golang"],
	// the name alone, because the text does not use the scope
	["phpunit/phpunit", "PHPUnit is a testing framework", "PHPUnit"],
	["org.junit.jupiter:junit-jupiter", "JUnit Jupiter", "JUnit Jupiter"],
	// a Go module's major version is no part of its name
	["github.com/redis/go-redis/v9", "go-redis is the Redis client for Go", "go-redis"],
	["gopkg.in/yaml.v3", "YAML support for Go", "YAML"],
	["@example/v2", "", "v2"],
	// many marks in a row take no longer than one
	[`kettle${"-".repeat(60)}lid`, `Kettle${"-".repeat(60)}rim and Kettle Lid`, "Kettle Lid"],
])(
	"the name of %s has its scope if the maker writes both or if the name is generic",
	(packageName, makerText, displayName) => {
		expect(toPackageDisplayName(packageName, [makerText])).toBe(displayName)
	},
)

test("a very long text is read in less than five seconds", () => {
	const startedAt = performance.now()
	for (const textToRepeat of ["<", "`", "](", "```", "zod-", "https://"]) {
		toPackageDisplayName("zod", [textToRepeat.repeat(400_000)])
	}
	expect(performance.now() - startedAt).toBeLessThan(5_000)
})

test("the README of the package's folder counts beside the README of its repository", async () => {
	const readmeTextByUrl: Record<string, string> = {
		"https://github.com/TanStack/router": "TanStack Router",
		"https://github.com/TanStack/router/tree/HEAD/packages/react-start/": "TanStack React Start",
	}
	const readReleaseNotesPageSpy = spyOn(releaseNotesPage, "readReleaseNotesPage").mockImplementation(
		async (pageUrl) => readmeTextByUrl[pageUrl] ?? null,
	)
	const packageMetadata = toPackageMetadata("@tanstack/react-start", {
		url: "git+https://github.com/TanStack/router.git",
		directory: "packages/react-start",
	})
	expect(
		await readPackageDisplayName({
			packageName: "@tanstack/react-start",
			releaseNotesText: "react-start 2.0",
			packageMetadata,
		}),
	).toBe("TanStack React Start")
	expect(readReleaseNotesPageSpy.mock.calls.map(([pageUrl]) => pageUrl).toSorted()).toEqual(
		Object.keys(readmeTextByUrl).toSorted(),
	)
})

test("the release notes alone name a package if its README can't be read or the registry has no record of the package", async () => {
	const readReleaseNotesPageSpy = spyOn(releaseNotesPage, "readReleaseNotesPage").mockRejectedValue(
		new Error("GitHub is down"),
	)
	const packageMetadata = toPackageMetadata("phpunit/phpunit", "https://github.com/sebastianbergmann/phpunit")
	for (const packageMetadataOrNull of [packageMetadata, null]) {
		expect(
			await readPackageDisplayName({
				packageName: "phpunit/phpunit",
				releaseNotesText: "PHPUnit 13 needs PHP 8.4.",
				packageMetadata: packageMetadataOrNull,
			}),
		).toBe("PHPUnit")
	}
	expect(readReleaseNotesPageSpy).toHaveBeenCalledTimes(1)
})

function toPackageMetadata(
	packageName: string,
	registeredRepository: SkillPackageMetadata["repository"],
): SkillPackageMetadata {
	return { name: packageName, repository: registeredRepository, versions: {}, "dist-tags": { latest: "1.0.0" } }
}
