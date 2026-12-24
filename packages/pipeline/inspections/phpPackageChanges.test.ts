// check what Tech Stack reports for the packages of a Composer project: the changes and their Fix Prompts
import { afterEach, expect, test } from "bun:test"
import { files as npmFiles } from "./packageChangeTestFixtures"
import {
	FAKER_RELEASES,
	GUZZLE_LOCK_ENTRY,
	GUZZLE_RELEASES,
	GUZZLE_REPOSITORY,
	PRICES_FILE_TEXT,
	readPhpPackageReport,
	restorePackagist,
	stubPackagist,
	toBlockedReleaseNote,
	toComposerLock,
	toComposerManifest,
} from "./phpPackageTestFixtures"

afterEach(restorePackagist)

test("a release that adds to a called method reports an adoption with the Composer command that moves to it", async () => {
	stubPackagist({
		releasesByPackageName: { "guzzlehttp/guzzle": GUZZLE_RELEASES },
		repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
	})
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
		findings: packageFindings,
		unfinishedSubjects,
	} = await readPhpPackageReport()
	expect(packageCoverageGaps).toEqual([])
	expect(unfinishedSubjects).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			ecosystem: "composer",
			packageName: "guzzlehttp/guzzle",
			installedPackageVersion: "7.8.1",
			targetPackageVersion: "7.10.0",
			packageChangeKinds: ["New features"],
			packageChangeSummary: "- Add a timeout to `Client::sendRequest`",
			packageEvidenceUrl: "https://github.com/guzzlehttp/guzzle/releases/tag/7.10.0",
			packageRepositoryUrl: "https://github.com/guzzlehttp/guzzle",
			declaringWorkspacePaths: ["."],
			declarationPath: "composer.json",
			declarationLine: 3,
			packageCallSites: [{ filePath: "src/Prices.php", line: 15 }],
			isPackageMigrationPlanRequired: false,
		},
	])
	expect(packageFindings).toMatchObject([
		{ filePath: "src/Prices.php", focusLine: 15, findingType: "adoptPackageFeature" },
	])

	// expect the requirement's line, the folder, the commands and the cited call in the fix
	expect(packageFixes[packageChanges[0]?.packageChangeActionId ?? ""]).toBe(
		[
			"Move guzzlehttp/guzzle to 7.10.0",
			"- Add a timeout to `Client::sendRequest`",
			"https://github.com/guzzlehttp/guzzle/releases/tag/7.10.0",
			`The requirement at \`composer.json:3\` allows 7.10.0. In the repository root, run \`composer update guzzlehttp/guzzle --with-dependencies\`, \`composer validate --no-check-publish\`. ${toBlockedReleaseNote("guzzlehttp/guzzle 7.10.0")}`,
			"src/Prices.php:15",
		].join("\n"),
	)
})

test("a package whose classes have no prefix of their own gets no adoption, and its gap says why", async () => {
	stubPackagist({
		releasesByPackageName: { "guzzlehttp/guzzle": GUZZLE_RELEASES },
		repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
	})

	// list the folder of the classes and no prefix in the lock, so the call of the client binds to no package
	const lockPackages = [
		{ name: "guzzlehttp/guzzle", version: "7.8.1", lockEntryFields: { autoload: { classmap: ["src/"] } } },
	]
	const { packageChanges, packageCoverageGaps } = await readPhpPackageReport({
		packageMetadata: [["composer.lock", toComposerLock({ packages: lockPackages })]],
	})
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual([
		{
			filePath: "composer.json",
			packageName: "guzzlehttp/guzzle",
			packageCoverageReason:
				"Couldn’t tell which code uses this package, because its classes have no prefix of their own.",
		},
	])
})

test("a breaking release that the requirement does not allow is a review with a migration plan", async () => {
	stubPackagist({
		releasesByPackageName: {
			"guzzlehttp/guzzle": [{ version: "8.0.0", publishedAt: "2026-07-01T00:00:00Z" }, ...GUZZLE_RELEASES.slice(1)],
		},
		repositories: {
			"guzzlehttp/guzzle": {
				releases: [
					{
						tagName: "8.0.0",
						publishedAt: "2026-07-01T00:00:00Z",
						body: "## Breaking changes\n\n- `Client::sendRequest()` returns a promise",
					},
				],
			},
		},
	})
	const { packageChanges, fixes: packageFixes, findings: packageFindings } = await readPhpPackageReport()
	expect(packageChanges).toMatchObject([
		{ targetPackageVersion: "8.0.0", packageChangeKinds: ["Breaking changes"], isPackageMigrationPlanRequired: true },
	])
	expect(packageFindings).toMatchObject([{ findingType: "reviewPackageChange", fixEffort: "large" }])

	// expect the fix to say what to confirm, because the release names no PHP version
	const packageFix = packageFixes[packageChanges[0]?.packageChangeActionId ?? ""]
	expect(packageFix).toContain('run `composer require "guzzlehttp/guzzle:^8.0" --with-dependencies`')
	expect(packageFix).toContain("8.0.0 names no PHP version. Confirm that it runs on PHP 8.2.")
})

test("a release that needs a newer PHP is no target, and an older release that fits can be", async () => {
	stubPackagist({
		releasesByPackageName: {
			"guzzlehttp/guzzle": [
				{ version: "7.11.0", publishedAt: "2026-07-01T00:00:00Z", phpVersions: ">=8.4" },
				...GUZZLE_RELEASES,
			],
		},
		repositories: {
			"guzzlehttp/guzzle": {
				releases: [
					{ tagName: "7.11.0", publishedAt: "2026-07-01T00:00:00Z", body: "- Add retries to `Client::sendRequest`" },
					...(GUZZLE_REPOSITORY.releases ?? []),
				],
			},
		},
	})
	const readTargetVersions = async (manifestFields: Record<string, unknown>): Promise<(string | undefined)[]> => {
		const manifestText = toComposerManifest({ "guzzlehttp/guzzle": "^7.8", php: "^8.2" }, manifestFields)
		const snapshotFiles = new Map([
			["composer.json", manifestText],
			["src/Prices.php", PRICES_FILE_TEXT],
		])
		const { packageChanges } = await readPhpPackageReport({ snapshotFiles })
		return packageChanges.map(({ targetPackageVersion }) => targetPackageVersion)
	}
	expect(await readTargetVersions({})).toEqual(["7.10.0"])

	// take the version that Composer installs for over the lowest one that the project allows
	expect((await readTargetVersions({ config: { platform: { php: "8.4.1" } } })).toSorted()).toEqual([
		"7.10.0",
		"7.11.0",
	])
})

test("an abandoned package is replaced by the package that Packagist names, without a use to cite", async () => {
	// give the package old classes with no prefix of their own, so no use binds to it
	stubPackagist({
		releasesByPackageName: {
			"symfony/mailer": [{ version: "v7.4.0", publishedAt: "2026-11-01T00:00:00Z", phpVersions: ">=8.2" }],
		},
		repositories: { "symfony/mailer": {} },
	})
	const snapshotFiles = new Map([
		["composer.json", toComposerManifest({ "swiftmailer/swiftmailer": "^6.3", php: "^8.2" })],
		["src/Mail.php", "<?php\n\n$message = new Swift_Message('Hello');\n"],
	])
	const lockPackages = [{ name: "swiftmailer/swiftmailer", version: "v6.3.0" }]
	const { packageChanges, findings: packageFindings } = await readPhpPackageReport({
		snapshotFiles,
		packageMetadata: [["composer.lock", toComposerLock({ packages: lockPackages })]],
	})

	// expect Packagist's page and the line of the requirement in the change
	expect(packageChanges).toMatchObject([
		{
			packageName: "swiftmailer/swiftmailer",
			replacementPackageName: "symfony/mailer",
			replacementPackageVersion: "v7.4.0",
			packageChangeKinds: ["Replacements"],
			packageChangeSummary: "Replace swiftmailer/swiftmailer with symfony/mailer",
			packageChangeReason:
				"Author deprecation: Package marked as abandoned on Packagist. symfony/mailer v7.4.0 was published 2026-11-01.",
			packageEvidenceUrl: "https://packagist.org/packages/swiftmailer/swiftmailer",
			packageCallSites: [],
			isPackageMigrationPlanRequired: true,
		},
	])
	expect(packageFindings).toMatchObject([{ filePath: "composer.json", focusLine: 3, findingType: "replacePackage" }])
	expect(packageFindings[0]?.fix).toBe(
		`Replace swiftmailer/swiftmailer with symfony/mailer v7.4.0. Check the migration guide. Change each use of swiftmailer/swiftmailer. In the repository root, run \`composer remove swiftmailer/swiftmailer --no-update\`, \`composer require "symfony/mailer:^7.4" --with-dependencies\`, \`composer validate --no-check-publish\`. If Composer reports a conflict, upgrade the packages that cause it too, with \`--with-all-dependencies\` instead of \`--with-dependencies\`.`,
	)
})

test("an abandoned package with no named replacement is a review, and one for development stays there", async () => {
	stubPackagist({ releasesByPackageName: FAKER_RELEASES, repositories: { "fakerphp/faker": {} } })
	const manifestText = toComposerManifest(
		{ "fruitcake/laravel-cors": "^3.0", php: "^8.2" },
		{ "require-dev": { "fzaninotto/faker": "^1.9" }, scripts: { test: "phpunit" } },
	)
	const { packageChanges, findings: packageFindings } = await readPhpPackageReport({
		snapshotFiles: new Map([["composer.json", manifestText]]),
		packageMetadata: [
			[
				"composer.lock",
				toComposerLock({
					packages: [{ name: "fruitcake/laravel-cors", version: "v3.0.0", classPrefixes: ["Fruitcake\\Cors\\"] }],
					packagesForDevelopment: [{ name: "fzaninotto/faker", version: "v1.9.2", classPrefixes: ["Faker\\"] }],
				}),
			],
		],
	})
	expect(packageChanges.map(({ packageChangeSummary }) => packageChangeSummary)).toEqual([
		"Replace fzaninotto/faker with fakerphp/faker",
		"fruitcake/laravel-cors is abandoned.",
	])

	// expect the review to ask for a maintained package and to give the project's own checks
	const [replacementFinding, reviewFinding] = packageFindings
	expect(reviewFinding).toMatchObject({ filePath: "composer.json", focusLine: 3, findingType: "reviewPackageChange" })
	expect(reviewFinding?.fix).toContain("Identify a maintained replacement that fits the repository’s PHP version.")
	expect(reviewFinding?.fix).toEndWith(
		"In the repository root, run `composer validate --no-check-publish` and `composer test`.",
	)

	// expect the replacement of a package for development to be one too
	expect(replacementFinding).toMatchObject({ findingType: "replacePackage", focusLine: 7 })
	expect(replacementFinding?.fix).toContain(
		'run `composer remove fzaninotto/faker --no-update --dev`, `composer require "fakerphp/faker:^1.24" --with-dependencies --dev`,',
	)
})

test("a module that shares the lock above it gets its own line and the command of the folder with the lock", async () => {
	stubPackagist({
		releasesByPackageName: { "guzzlehttp/guzzle": GUZZLE_RELEASES },
		repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
	})
	const snapshotFiles = new Map([
		["composer.json", toComposerManifest({ "acme/billing": "*", php: "^8.2" }, { name: "acme/shop" })],
		["packages/billing/composer.json", toComposerManifest({ "guzzlehttp/guzzle": "~7.8.0" }, { name: "acme/billing" })],
		["packages/billing/src/Prices.php", PRICES_FILE_TEXT],
	])
	const { packageChanges, packageCoverageGaps, fixes: packageFixes } = await readPhpPackageReport({ snapshotFiles })
	expect(packageCoverageGaps).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			declaringWorkspacePaths: ["packages/billing"],
			declarationPath: "packages/billing/composer.json",
			declarationLine: 3,
			packageCallSites: [{ filePath: "packages/billing/src/Prices.php", line: 15 }],
		},
	])
	expect(packageFixes[packageChanges[0]?.packageChangeActionId ?? ""]).toContain(
		"Set the requirement at `packages/billing/composer.json:3` to `^7.10`. In the repository root, run `composer update guzzlehttp/guzzle --with-dependencies`,",
	)
})

test("a picked folder takes its packages from the composer.json and the lock above it", async () => {
	stubPackagist({
		releasesByPackageName: { "guzzlehttp/guzzle": GUZZLE_RELEASES },
		repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
	})
	// select the folder alone. the files above it are metadata
	const { packageChanges, packageCoverageGaps } = await readPhpPackageReport({
		snapshotFiles: new Map([["shop/src/Prices.php", PRICES_FILE_TEXT]]),
		packageMetadata: [
			["shop/composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8", php: "^8.2" })],
			["shop/composer.lock", toComposerLock({ packages: [GUZZLE_LOCK_ENTRY] })],
		],
	})
	expect(packageCoverageGaps).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			declarationPath: "shop/composer.json",
			declarationLine: 3,
			packageCallSites: [{ filePath: "shop/src/Prices.php", line: 15 }],
		},
	])
})

test("an exact requirement with no lock finds the release that Packagist lists in another form", async () => {
	stubPackagist({ releasesByPackageName: FAKER_RELEASES, repositories: { "fakerphp/faker": {} } })
	const manifestText = toComposerManifest({ "fzaninotto/faker": "1.9.2", php: "^8.2" })
	const { packageChanges, findings: packageFindings } = await readPhpPackageReport({
		snapshotFiles: new Map([["composer.json", manifestText]]),
		packageMetadata: [],
	})
	expect(packageChanges).toMatchObject([
		{ installedPackageVersion: "v1.9.2", packageChangeSummary: "Replace fzaninotto/faker with fakerphp/faker" },
	])
	expect(packageFindings).toMatchObject([{ filePath: "composer.json", focusLine: 3 }])
})

test("a PHP package and an npm package keep their own rows in one report", async () => {
	stubPackagist({
		releasesByPackageName: { "guzzlehttp/guzzle": GUZZLE_RELEASES },
		repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
	})
	const { packageChanges, fixes: packageFixes } = await readPhpPackageReport({
		snapshotFiles: new Map([
			...npmFiles,
			["backend/composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8", php: "^8.2" })],
			["backend/src/Prices.php", PRICES_FILE_TEXT],
		]),
		packageMetadata: [
			["backend/composer.lock", toComposerLock({ packages: [GUZZLE_LOCK_ENTRY] })],
			["package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })],
		],
	})
	const packageChangeLabels = packageChanges.map(
		({ ecosystem: packageEcosystem = "npm", packageName }) => `${packageEcosystem} ${packageName}`,
	)
	expect(packageChangeLabels.toSorted()).toEqual(["composer guzzlehttp/guzzle", "npm pages"])
	expect(Object.values(packageFixes)).toHaveLength(2)
})
