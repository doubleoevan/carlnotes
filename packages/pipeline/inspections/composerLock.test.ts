// check which release a composer.lock gives a requirement, and which package it gives a class
import { expect, test } from "bun:test"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	type ComposerLock,
	findInstalledPackage,
	findPackageNameOfClass,
	isComposerPackageName,
	readComposerLock,
} from "./composerLock"
import { toComposerLock, toPackageCommit } from "./phpPackageTestFixtures"

// read a lock that has to parse
function readTestLock(lockText: string): ComposerLock {
	const packageCoverageGaps: PackageCoverageGap[] = []
	const composerLock = readComposerLock(new Map([["composer.lock", lockText]]), "composer.lock", packageCoverageGaps)

	// expect no gap, which a lock that does not parse would leave
	expect(packageCoverageGaps).toEqual([])
	if (!composerLock) {
		throw new Error("The lock did not parse")
	}
	return composerLock
}

// find what a project with no repositories of its own installs
const findTestPackage = (
	composerLock: ComposerLock | undefined,
	packageName: string,
	versionConstraint: string,
): ReturnType<typeof findInstalledPackage> =>
	findInstalledPackage({ composerLock, packageName, versionConstraint, hasRepositories: false })

const NOT_LISTED_REASON = "Couldn’t match this requirement to one version in composer.lock."

test("a requirement takes the version, the commit and the classes that the lock names", () => {
	const composerLock = readTestLock(
		toComposerLock({
			packages: [{ name: "GuzzleHttp/Guzzle", version: "7.8.1", classPrefixes: ["GuzzleHttp\\"] }],
			packagesForDevelopment: [
				{ name: "phpunit/phpunit", version: "11.5.2", lockEntryFields: { autoload: { classmap: ["src/"] } } },
				{ name: "acme/tools", version: "v2.0.0", lockEntryFields: { source: null } },
				{ name: "acme/list", version: "1.0", lockEntryFields: { source: null, dist: null } },
			],
		}),
	)
	expect(findTestPackage(composerLock, "guzzlehttp/guzzle", "^7.8")).toMatchObject({
		packageVersion: "7.8.1",
		sourceCommit: toPackageCommit("GuzzleHttp/Guzzle", "7.8.1"),
		areClassesKnown: true,
	})

	// expect no known classes from a class map, which names folders alone, and the archive's commit for a release with no
	// source
	expect(findTestPackage(composerLock, "phpunit/phpunit", "^11")).toMatchObject({ areClassesKnown: false })
	expect(findTestPackage(composerLock, "acme/tools", "^2")).toMatchObject({
		packageVersion: "v2.0.0",
		sourceCommit: toPackageCommit("acme/tools", "v2.0.0"),
		areClassesKnown: true,
	})
	expect(findTestPackage(composerLock, "acme/list", "1.*")).toMatchObject({ sourceCommit: undefined })
})

test.each([
	["acme/missing", "^1", NOT_LISTED_REASON],
	[
		"illuminate/support",
		"^12",
		"The installed laravel/framework takes the place of this package, so its own releases don’t apply.",
	],
	[
		"psr/log-implementation",
		"^3",
		"The installed monolog/monolog takes the place of this package, so its own releases don’t apply.",
	],
	["acme/hidden", "^1", NOT_LISTED_REASON],
	["acme/twice", "^1", NOT_LISTED_REASON],
	["acme/branch", "dev-main", "composer.lock installs this package from a branch, so its releases don’t apply."],
	["acme/line", "2.x-dev", "composer.lock installs this package from a branch, so its releases don’t apply."],
	["acme/local", "*", "composer.lock installs this package from a source other than Packagist."],
	["acme/company", "^1", "composer.lock installs this package from a source other than Packagist."],
	["acme/kettle", "^2", NOT_LISTED_REASON],
	["acme/kettle", "newest", "Couldn’t read the versions that this requirement allows."],
])("%s at %s has a gap", (packageName, versionConstraint, packageCoverageReason) => {
	const composerLock = readTestLock(
		toComposerLock({
			packages: [
				{
					name: "laravel/framework",
					version: "v12.1.0",
					lockEntryFields: { replace: { "illuminate/support": "self.version" } },
				},
				{
					name: "monolog/monolog",
					version: "3.8.0",
					lockEntryFields: { provide: { "psr/log-implementation": "3.0.0" } },
				},
				// a name that Packagist could not list is not repeated in a gap
				{ name: "https://git.corp.example/x", version: "1.0.0", lockEntryFields: { replace: { "acme/hidden": "*" } } },
				{ name: "acme/twice", version: "1.0.0" },
				{ name: "acme/twice", version: "1.1.0" },
				{ name: "acme/branch", version: "dev-main" },
				{ name: "acme/line", version: "2.x-dev" },
				// Composer records no address for a package of a folder, and the server's own one for any other source
				{ name: "acme/local", version: "1.0.0", lockEntryFields: { "notification-url": undefined } },
				{
					name: "acme/company",
					version: "1.0.0",
					lockEntryFields: { "notification-url": "https://packages.corp.example/downloads/" },
				},
				{ name: "acme/kettle", version: "1.2.3" },
			],
		}),
	)
	expect(findTestPackage(composerLock, packageName, versionConstraint)).toBe(packageCoverageReason)
	expect(packageCoverageReason).not.toMatch(/corp/)
})

test("with no lock only an exact version of a project with no repositories names the installed version", () => {
	const installedPackage = findTestPackage(undefined, "acme/kettle", "1.2.3")
	expect(installedPackage).toEqual({ packageVersion: "1.2.3", areClassesKnown: false })
	const packageCoverageReason =
		"Couldn’t read a composer.lock for this project, so the installed version or its source is unknown."
	expect(findTestPackage(undefined, "acme/kettle", "^1.2")).toBe(packageCoverageReason)

	// expect no version if the project lists repositories, because the package can come from one of them
	const packageOptions = { composerLock: undefined, packageName: "acme/kettle", versionConstraint: "1.2.3" }
	expect(findInstalledPackage({ ...packageOptions, hasRepositories: true })).toBe(packageCoverageReason)
})

test("a class belongs to the package with the longest prefix that covers it", () => {
	const composerLock = readTestLock(
		toComposerLock({
			packages: [
				{ name: "symfony/symfony", version: "v7.4.0", classPrefixes: ["Symfony\\Component\\"] },
				{ name: "symfony/mailer", version: "v7.4.0", classPrefixes: ["Symfony\\Component\\Mailer\\"] },
				{ name: "league/flysystem", version: "3.0.0", classPrefixes: ["League\\Flysystem\\"] },
				{ name: "league/flysystem-local", version: "3.0.0", classPrefixes: ["League\\Flysystem\\"] },
				{ name: "twig/twig", version: "v1.42.0", lockEntryFields: { autoload: { "psr-0": { Twig_: "lib/" } } } },
				{
					name: "mockery/mockery",
					version: "1.6.0",
					lockEntryFields: { autoload: { "psr-0": { Mockery: "library/" } } },
				},
				// a prefix that fits every class and one longer than any real prefix say nothing
				{ name: "acme/everything", version: "1.0.0", classPrefixes: [""] },
				{ name: "acme/long", version: "1.0.0", classPrefixes: [`${"Long\\".repeat(40)}`] },
			],
		}),
	)
	const packageNameByClassName = {
		"Symfony\\Component\\Mailer\\Mailer": "symfony/mailer",
		"Symfony\\Component\\Mime\\Email": "symfony/symfony",
		"Symfony\\Bundle\\Kit": undefined,
		// two packages have the prefix
		"League\\Flysystem\\Filesystem": undefined,
		Twig_Environment: "twig/twig",
		Twig: undefined,
		Mockery: "mockery/mockery",
		"Mockery\\Mock": "mockery/mockery",
		Mockery_Mock: "mockery/mockery",
		"MockeryTools\\Mock": undefined,
		[`${"Long\\".repeat(40)}Name`]: undefined,
		"App\\Kettle": undefined,
	}
	for (const [className, packageName] of Object.entries(packageNameByClassName)) {
		expect([className, findPackageNameOfClass(composerLock, className)]).toEqual([className, packageName])
	}

	// expect no known classes for either of two packages with one prefix
	expect(findTestPackage(composerLock, "league/flysystem", "^3")).toMatchObject({ areClassesKnown: false })
	expect(findTestPackage(composerLock, "acme/everything", "^1")).toMatchObject({ areClassesKnown: false })
	expect(findTestPackage(composerLock, "symfony/symfony", "^7")).toMatchObject({ areClassesKnown: true })
})

test("a package that adds classes to a namespace of another package has only those classes", () => {
	// each package with the prefix that its own composer.json maps
	const lockPackages = Object.entries({
		"laravel/framework": "Illuminate\\",
		"laravel/legacy-factories": "Illuminate\\Database\\Eloquent\\",
		"laravel/slack-notification-channel": "Illuminate\\Notifications\\",
		"laravel/vonage-notification-channel": "Illuminate\\Notifications\\",
		"filament/filament": "Filament\\",
		"filament/forms": "Filament\\Forms\\",
		"filament/spatie-laravel-media-library-plugin": "Filament\\",
		"filament/spatie-laravel-settings-plugin": "Filament\\",
		"psr/http-message": "Psr\\Http\\Message\\",
		"psr/http-factory": "Psr\\Http\\Message\\",
	}).map(([packageName, classPrefix]) => ({ name: packageName, version: "1.0.0", classPrefixes: [classPrefix] }))
	const composerLock = readTestLock(toComposerLock({ packages: lockPackages }))
	const packageNameByClassName = {
		"Illuminate\\Notifications\\Messages\\MailMessage": "laravel/framework",
		"Illuminate\\Notifications\\Messages\\SlackMessage": "laravel/slack-notification-channel",
		"Illuminate\\Notifications\\Slack\\BlockKit\\Blocks\\SectionBlock": "laravel/slack-notification-channel",
		"Illuminate\\Notifications\\Messages\\VonageMessage": "laravel/vonage-notification-channel",
		"Illuminate\\Database\\Eloquent\\Builder": "laravel/framework",
		"Illuminate\\Database\\Eloquent\\Factories\\Factory": "laravel/framework",
		"Illuminate\\Database\\Eloquent\\FactoryBuilder": "laravel/legacy-factories",
		"Filament\\Panel": "filament/filament",
		"Filament\\Pages\\Page": "filament/filament",
		"Filament\\Pages\\SettingsPage": "filament/spatie-laravel-settings-plugin",
		"Filament\\Forms\\Components\\TextInput": "filament/forms",
		"Filament\\Forms\\Components\\SpatieMediaLibraryFileUpload": "filament/spatie-laravel-media-library-plugin",
		"Psr\\Http\\Message\\ResponseInterface": "psr/http-message",
		"Psr\\Http\\Message\\ResponseFactoryInterface": "psr/http-factory",
	}
	for (const [className, packageName] of Object.entries(packageNameByClassName)) {
		expect([className, findPackageNameOfClass(composerLock, className)]).toEqual([className, packageName])
	}

	// expect the classes of each package to be known, although two or three packages map one prefix
	for (const lockPackage of lockPackages) {
		expect([lockPackage.name, findTestPackage(composerLock, lockPackage.name, "^1")]).toMatchObject([
			lockPackage.name,
			{ areClassesKnown: true },
		])
	}
})

test("a lock that does not parse has one gap, and a missing or an unread one has none", () => {
	const lockPath = "apps/shop/composer.lock"
	for (const lockText of [
		'{"packages": [',
		"[]",
		"{}",
		'{"packages": {"acme/kettle": "1.0.0"}}',
		"[".repeat(500_000),
	]) {
		const packageCoverageGaps: PackageCoverageGap[] = []
		expect(readComposerLock(new Map([[lockPath, lockText]]), lockPath, packageCoverageGaps)).toBeUndefined()
		expect(packageCoverageGaps).toEqual([
			{ filePath: lockPath, packageCoverageReason: "Couldn’t parse composer.lock." },
		])
	}

	// expect no second gap for a lock over the size limit, which the read already reported
	for (const snapshotFiles of [new Map<string, string>(), new Map([[lockPath, ""]])]) {
		const packageCoverageGaps: PackageCoverageGap[] = []
		expect(readComposerLock(snapshotFiles, lockPath, packageCoverageGaps)).toBeUndefined()
		expect(packageCoverageGaps).toEqual([])
	}
})

test("fields with another form read as empty ones", () => {
	const composerLock = readTestLock(
		toComposerLock({
			packages: [
				{
					name: "acme/kettle",
					version: "1.2.3",
					lockEntryFields: { autoload: "src", source: "git", dist: [], replace: [], provide: null },
				},
			],
			lockFields: { "packages-dev": null, "platform-overrides": [] },
		}),
	)
	expect(composerLock.platformPhpVersion).toBeUndefined()
	expect(findTestPackage(composerLock, "acme/kettle", "^1")).toMatchObject({
		packageVersion: "1.2.3",
		sourceCommit: undefined,
	})
})

test("a lock made to be slow ends within the test's time limit", () => {
	// one package 20,000 times, 50,000 prefixes, 20,000 packages with one prefix and a value with thousands of levels
	const nestedJson = JSON.parse(`${'{"level":'.repeat(3_000)}1${"}".repeat(3_000)}`)
	const classPrefixes = Array.from({ length: 50_000 }, (_, i) => `Kettle${i}\\`)
	const lockTexts = [
		toComposerLock({ packages: Array.from({ length: 20_000 }, () => ({ name: "acme/kettle", version: "1.2.3" })) }),
		toComposerLock({ packages: [{ name: "acme/kettle", version: "1.2.3", classPrefixes }] }),
		toComposerLock({
			packages: ["acme/kettle", ...Array.from({ length: 20_000 }, (_, i) => `acme/kettle${i}`)].map((packageName) => ({
				name: packageName,
				version: "1.2.3",
				classPrefixes: ["Kettle\\"],
			})),
		}),
		toComposerLock({ packages: [{ name: "acme/kettle", version: "1.2.3", lockEntryFields: { extra: nestedJson } }] }),
	]

	// read each lock and look 100,000 classes up in it
	for (const lockText of lockTexts) {
		const composerLock = readTestLock(lockText)
		expect(findTestPackage(composerLock, "acme/kettle", "^1")).toMatchObject({ packageVersion: "1.2.3" })

		// half of the classes have a namespace of their own, and half of them share one
		for (let i = 0; i < 50_000; i++) {
			findPackageNameOfClass(composerLock, `Kettle${i}\\Lid`)
			findPackageNameOfClass(composerLock, `Kettle\\Lid${i}`)
		}
	}
})

test.each([
	["monolog/monolog", true],
	["league/flysystem-aws-s3-v3", true],
	["a.b_c/d--e", true],
	["Monolog/monolog", false],
	["monolog", false],
	["monolog/monolog/extra", false],
	["../monolog", false],
	["monolog/monolog?x=1", false],
	["-acme/kettle", false],
	["acme/kettle-", false],
	[`acme/${"k".repeat(200)}`, false],
	["", false],
])("%s is a package's name: %p", (packageName, isPackageName) => {
	expect(isComposerPackageName(packageName)).toBe(isPackageName)
})
