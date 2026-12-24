// check the steps that a Fix Prompt gives for a Composer project
import { expect, test } from "bun:test"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toComposerUpgradeSteps } from "./composerUpgradeSteps"
import type { PackageDependency } from "./packageDependencies"
import { toBlockedReleaseNote } from "./phpPackageTestFixtures"

// a project whose own lock installs the package, with a known PHP version
const packageDependency: PackageDependency = {
	ecosystem: "composer",
	packageName: "guzzlehttp/guzzle",
	installedPackageVersion: "7.8.1",
	workspace: ".",
	buildRootFolder: ".",
	packageCallSites: [],
	declarationPath: "composer.json",
	declarationLine: 12,
	composerRequirement: { versionConstraint: "^7.8", isForDevelopment: false },
	phpVersion: "8.2",
	readReleaseEngines: () => ({ php: "^7.2.5 || ^8.0" }),
	node: null,
	packageManager: "composer",
	workspaceCheckCommands: ["composer validate --no-check-publish", "composer test"],
	peers: {},
	hasPublicPackageArchive: false,
}

// a module whose composer.json shares the lock of the project above it
const moduleFields: Partial<PackageDependency> = {
	workspace: "packages/billing",
	declarationPath: "packages/billing/composer.json",
	declarationLine: 9,
}
const CHECK_COMMANDS = "`composer validate --no-check-publish` and `composer test`"
const BLOCKED_REPLACEMENT_NOTE =
	"If Composer reports a conflict, upgrade the packages that cause it too, with `--with-all-dependencies` instead of `--with-dependencies`."

function toTestUpgradeSteps(
	dependencyFields: Partial<PackageDependency> = {},
	packageChangeFields: Partial<InspectionPackageChange> = {},
): string {
	const packageChange = {
		packageName: "guzzlehttp/guzzle",
		targetPackageVersion: "7.10.0",
		...packageChangeFields,
	} as InspectionPackageChange
	return toComposerUpgradeSteps(packageChange, { ...packageDependency, ...dependencyFields })
}

test("a requirement that allows the release moves the lock alone", () => {
	expect(toTestUpgradeSteps()).toBe(
		`The requirement at \`composer.json:12\` allows 7.10.0. In the repository root, run \`composer update guzzlehttp/guzzle --with-dependencies\`, ${CHECK_COMMANDS}. ${toBlockedReleaseNote("guzzlehttp/guzzle 7.10.0")}`,
	)
	expect(toTestUpgradeSteps({ workspace: "apps/shop", buildRootFolder: "apps/shop" })).toContain(
		"In `apps/shop`, run `composer",
	)

	// move a module with the lock above it
	expect(toTestUpgradeSteps(moduleFields)).toStartWith(
		"The requirement at `packages/billing/composer.json:9` allows 7.10.0. In the repository root, run `composer update guzzlehttp/guzzle --with-dependencies`,",
	)
})

test("a requirement that does not allow the release changes with it", () => {
	const targetVersion = { targetPackageVersion: "8.0.0" }
	expect(toTestUpgradeSteps({}, targetVersion)).toBe(
		`The requirement at \`composer.json:12\` does not allow 8.0.0. In the repository root, run \`composer require "guzzlehttp/guzzle:^8.0" --with-dependencies\`, ${CHECK_COMMANDS}. ${toBlockedReleaseNote("guzzlehttp/guzzle 8.0.0")}`,
	)

	// keep a package for development one
	const developmentRequirement = { versionConstraint: "^7.8", isForDevelopment: true }
	expect(toTestUpgradeSteps({ composerRequirement: developmentRequirement }, targetVersion)).toContain(
		'`composer require "guzzlehttp/guzzle:^8.0" --with-dependencies --dev`',
	)

	// keep an exact requirement exact in every form
	for (const versionConstraint of ["7.8.1", "=7.8.1", "v7.8.1"]) {
		const exactRequirement = { versionConstraint, isForDevelopment: false }
		expect(toTestUpgradeSteps({ composerRequirement: exactRequirement })).toContain(
			'`composer require "guzzlehttp/guzzle:7.10.0" --with-dependencies`',
		)
	}

	// change the module's requirement by hand, because `composer require` would write to the composer.json above it
	expect(toTestUpgradeSteps(moduleFields, targetVersion)).toStartWith(
		"Set the requirement at `packages/billing/composer.json:9` to `^8.0`. In the repository root, run `composer update guzzlehttp/guzzle --with-dependencies`,",
	)
})

test("a replacement comes in with the update that takes the old package out", () => {
	const packageReplacement = {
		packageName: "swiftmailer/swiftmailer",
		targetPackageVersion: undefined,
		replacementPackageName: "symfony/mailer",
		replacementPackageVersion: "7.2.3",
	}
	expect(toTestUpgradeSteps({}, packageReplacement)).toBe(
		`Change each use of swiftmailer/swiftmailer. In the repository root, run \`composer remove swiftmailer/swiftmailer --no-update\`, \`composer require "symfony/mailer:^7.2" --with-dependencies\`, ${CHECK_COMMANDS}. ${BLOCKED_REPLACEMENT_NOTE}`,
	)

	// name a package for development with the option, because Composer finds it only that way
	const developmentSteps = toTestUpgradeSteps(
		{ composerRequirement: { versionConstraint: "^6", isForDevelopment: true } },
		packageReplacement,
	)
	expect(developmentSteps).toContain(
		'`composer remove swiftmailer/swiftmailer --no-update --dev`, `composer require "symfony/mailer:^7.2" --with-dependencies --dev`',
	)

	// replace the requirement of a module by hand
	expect(toTestUpgradeSteps(moduleFields, packageReplacement)).toStartWith(
		"Replace the requirement at `packages/billing/composer.json:9` with `symfony/mailer` at `^7.2` and change each use. In the repository root, run `composer update symfony/mailer --with-dependencies`,",
	)
})

test("a deprecation with no version to move to gives the checks alone", () => {
	expect(toTestUpgradeSteps({ readReleaseEngines: undefined }, { targetPackageVersion: undefined })).toBe(
		`In the repository root, run ${CHECK_COMMANDS}.`,
	)
})

test("the steps say which side of the PHP requirement is unknown and nothing if both are known", () => {
	expect(toTestUpgradeSteps()).not.toContain("PHP")
	expect(toTestUpgradeSteps({ phpVersion: undefined })).toEndWith(
		"7.10.0 needs PHP `^7.2.5 || ^8.0`, and this project names no PHP version.",
	)

	// say that a release names no PHP version
	const readReleaseEngines = (): undefined => undefined
	expect(toTestUpgradeSteps({ readReleaseEngines })).toEndWith(
		"7.10.0 names no PHP version. Confirm that it runs on PHP 8.2.",
	)
	expect(toTestUpgradeSteps({ readReleaseEngines, phpVersion: undefined })).toEndWith(
		"7.10.0 names no PHP version. This project names none either.",
	)
})
