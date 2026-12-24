// the PHP selection tests: the output of Composer, Laravel and Symfony, a framework in an app's own repository,
// Drupal's file endings, namespace folders, the test rule of each kind, and the composer.json that Tech Stack needs
import { describe, expect, test } from "bun:test"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { toInspectableFiles } from "./inspectableFiles"
import { isInspectionSupportPath, selectInspectionFiles } from "./inspectionFilePriority"
import { isPhpTest } from "./inspectionFileRules"
import { findPackageManifestPath, findRootManifestPaths } from "./packageManifestPaths"
import { toPhpTreeRules } from "./phpTreeRules"
import { hasSupportedWorkspace, selectPackageMetadata } from "./pinnedPackageChangeRead"
import { measureTestTree, toTestTreeEntries } from "./repositoryTreeTestFixtures"

// PHP files in namespaces that are named like a folder rule
const NAMESPACE_PATHS = [
	"app/Evaluation/Score.php",
	"src/Build/Plan.php",
	"app/Models/Vendor/Contract.php",
	"src/Example/Kernel.php",
]

// tests by their folder and by their name
const TEST_PATHS = [
	"tests/Feature/OrderTest.php",
	"tests/Pest.php",
	"Tests/Unit/TotalsTest.php",
	"src/Billing/InvoiceTest.php",
	"src/Billing/InvoiceTestCase.php",
	"src/Billing/CheckoutCest.php",
	"src/Billing/TotalsCept.php",
	"src/Tests/OrderTotals.php",
]

// names that only look like tests, and the code that fills a database
const PRODUCTION_PATHS = [
	"app/Models/Contest.php",
	"app/Models/Test.php",
	"app/Latest.php",
	"database/seeders/OrderSeeder.php",
	"database/factories/OrderFactory.php",
]

// list the paths that a kind selects from a tree in the tree's order, for the whole repository
function toSelectedPaths(inspectionKind: InspectionKind, filePaths: string[]): string[] {
	const treeEntries = toTestTreeEntries(filePaths)
	return toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind }).files.map(
		(selectedFile) => selectedFile.path,
	)
}

// check the paths that every kind selects from a tree
function expectSelectedPaths(filePaths: string[], expectedPaths: string[]): void {
	for (const inspectionKind of inspectionKinds) {
		expect(toSelectedPaths(inspectionKind, filePaths)).toEqual(expectedPaths)
	}
}

describe("the output of Composer and of the frameworks", () => {
	test("leaves out installed packages, the bootstrap cache and built assets", () => {
		const outputPaths = [
			"vendor/laravel/framework/src/Illuminate/Support/Str.php",
			"resources/views/vendor/mail/button.blade.php",
			"public/build/assets/app.js",
			"bootstrap/cache/services.php",
		]
		expectSelectedPaths([...outputPaths, "bootstrap/app.php"], ["bootstrap/app.php"])
		expect(outputPaths.map(inspectionPathExclusion)).toEqual(outputPaths.map(() => "generated"))
	})

	test("leaves out the local environment file that Symfony writes as PHP", () => {
		expectSelectedPaths([".env.local.php", "shop/.env.local.php", "config/env.php"], ["config/env.php"])
	})

	test("leaves out a storage folder beside artisan alone", () => {
		const filePaths = [
			"apps/shop/artisan",
			"apps/shop/storage/framework/views/3f2a.php",
			"services/files/storage/Bucket.php",
		]
		expectSelectedPaths(filePaths, ["services/files/storage/Bucket.php"])
	})

	test("leaves out Symfony's cache folder beside composer.json alone", () => {
		const filePaths = ["shop/composer.json", "shop/var/cache/prod/Container.php", "jobs/var/cache/warmup.py"]
		expectSelectedPaths(filePaths, ["shop/composer.json", "jobs/var/cache/warmup.py"])
	})

	test("leaves out the helper files that an editor reads", () => {
		const helperPaths = [
			"_ide_helper.php",
			"_ide_helper_models.php",
			".phpstorm.meta.php",
			"tools/.phpstorm.meta.php/container.php",
		]
		expectSelectedPaths([...helperPaths, "app/ide_helper.php"], ["app/ide_helper.php"])
	})

	test("leaves out Composer's credentials and keeps a translation of the same name", () => {
		for (const inspectionKind of ["performance", "security", "quality"] as const) {
			const filePaths = ["composer.json", "auth.json", "lang/de/auth.json"]
			expect(toSelectedPaths(inspectionKind, filePaths)).toEqual(["composer.json", "lang/de/auth.json"])
		}
	})

	test("counts what the frameworks wrote with the generated files, and measures a module without it", async () => {
		// pick the storage folder as a module of its own. the artisan file beside it is in another one
		const filePaths = ["artisan", "app/Order.php", "storage/logs/laravel.php", "storage/framework/views/3f2a.php"]
		const repositoryMeasure = await measureTestTree("performance", filePaths)
		expect(repositoryMeasure.skipCounts).toEqual({ generated: 2 })
		expect(repositoryMeasure.modules.map((repositoryModule) => repositoryModule.path)).toEqual(["app"])
	})
})

describe("a committed WordPress core", () => {
	// the core with what WordPress ships in wp-content
	const corePaths = ["wp-load.php", "wp-admin/edit.php", "wp-includes/post.php"]
	const shippedPaths = [
		"wp-content/index.php",
		"wp-content/plugins/akismet/akismet.php",
		"wp-content/plugins/hello.php",
		"wp-content/plugins/index.php",
		"wp-content/themes/index.php",
		"wp-content/themes/ipsum/functions.php",
		"wp-content/themes/twentytwentyfive/functions.php",
	]

	test("leaves the core out beside a plugin or a theme that WordPress does not ship, and counts it", async () => {
		for (const ownCodePath of [
			"wp-content/themes/recipe-shop/functions.php",
			"wp-content/plugins/recipe-cards.php",
			"wp-content/mu-plugins/cache/cache.php",
		]) {
			for (const inspectionKind of ["performance", "security", "quality"] as const) {
				const selectedPaths = toSelectedPaths(inspectionKind, [...corePaths, ...shippedPaths, ownCodePath])
				expect(selectedPaths).toEqual(["wp-load.php", ...shippedPaths, ownCodePath])
			}
			// expect the report to count the files that the rule leaves out
			const repositoryMeasure = await measureTestTree("performance", [...corePaths, ownCodePath])
			expect(repositoryMeasure.skipCounts).toEqual({ generated: 2 })
		}
	})

	test("reads WordPress's own repository whole, and a folder of the same name with no core beside it", () => {
		const filePaths = [...corePaths, ...shippedPaths]
		expect(toSelectedPaths("performance", filePaths)).toEqual(filePaths)
		const pathsWithoutCore = ["lib/wp-includes/post.php", "wp-content/plugins/recipe-cards.php"]
		expect(toSelectedPaths("performance", pathsWithoutCore)).toEqual(pathsWithoutCore)
	})
})

describe("another framework that an app commits to its repository", () => {
	// files in the folders that the rule leaves out, files that a new app starts with, and an app's own code
	const committedFrameworks = [
		// CodeIgniter 3, with code of the app beside the framework's folders
		{
			shippedPaths: ["system/core/CodeIgniter.php", "system/libraries/Email.php"],
			entryPointPaths: ["index.php", "application/controllers/Welcome.php"],
			ownCodePaths: ["application/controllers/Orders.php", "system/shop/models/Order_model.php"],
		},
		// CodeIgniter 4
		{
			shippedPaths: ["system/CodeIgniter.php", "system/Model.php"],
			entryPointPaths: ["app/Controllers/BaseController.php", "app/Controllers/Home.php"],
			ownCodePaths: ["app/Controllers/Orders.php"],
		},
		// Yii 1
		{
			shippedPaths: ["framework/yii.php", "framework/cli/views/webapp/protected/components/Controller.php"],
			entryPointPaths: ["requirements/index.php"],
			ownCodePaths: ["protected/controllers/OrderController.php"],
		},
		// CakePHP 2, with the app's own code in another folder of lib
		{
			shippedPaths: ["lib/Cake/bootstrap.php", "lib/Cake/Model/Model.php"],
			entryPointPaths: ["app/Controller/PagesController.php", "app/Model/AppModel.php"],
			ownCodePaths: ["lib/Shop/Controller/OrdersController.php"],
		},
		// Drupal
		{
			shippedPaths: ["core/lib/Drupal.php", "core/modules/node/node.info.yml", "core/modules/node/node.module"],
			entryPointPaths: ["index.php"],
			ownCodePaths: ["modules/custom/shop/shop.info.yml", "modules/custom/shop/shop.module"],
		},
	]

	test("leaves the framework out beside an app's own code, and reads its own repository whole", () => {
		for (const { shippedPaths, entryPointPaths, ownCodePaths } of committedFrameworks) {
			const frameworkPaths = [...shippedPaths, ...entryPointPaths]
			expect(toSelectedPaths("performance", frameworkPaths)).toEqual(frameworkPaths)
			expect(toSelectedPaths("performance", [...frameworkPaths, ...ownCodePaths])).toEqual([
				...entryPointPaths,
				...ownCodePaths,
			])
		}
	})

	test("finds the framework in any folder of the repository", () => {
		const filePaths = [
			"shop/ci/core/CodeIgniter.php",
			"shop/ci/core/Loader.php",
			"shop/application/controllers/Orders.php",
		]
		expect(toSelectedPaths("performance", filePaths)).toEqual(filePaths.slice(2))
	})

	test("reads a tree of paths made to be slow in no time", () => {
		// name one folder of an app's code again and again, up to the longest path that Git allows
		const toLongPaths = (folderPath: string, fileName: string): string[] =>
			Array.from({ length: 1_700 }, (_, i) => `${i}/${folderPath.repeat(4_000 / folderPath.length)}${fileName}`)
		const startedAt = performance.now()
		for (const [markerPath, folderPath] of [
			["wp-load.php", "wp-content/plugins/"],
			["core/CodeIgniter.php", "controllers/"],
			["system/CodeIgniter.php", "app/Controllers/"],
			["framework/yii.php", "protected/"],
			["lib/Cake/bootstrap.php", "Model/"],
			["core/lib/Drupal.php", "a.info.yml/"],
		] as const) {
			for (const fileName of ["style.css", "a.php"]) {
				toPhpTreeRules(toTestTreeEntries([markerPath, ...toLongPaths(folderPath, fileName)]))
			}
		}
		expect(performance.now() - startedAt).toBeLessThan(1_500)
	})
})

describe("namespace folders", () => {
	test("reads a namespace that is named like a category in the ordinary order", () => {
		expectSelectedPaths(["composer.json", ...NAMESPACE_PATHS], ["composer.json", ...NAMESPACE_PATHS])
		expect(NAMESPACE_PATHS.filter(isInspectionSupportPath)).toEqual([])
		expect(NAMESPACE_PATHS.map(inspectionPathExclusion)).toEqual(NAMESPACE_PATHS.map(() => undefined))

		// rank a namespace with production code, ahead of a test
		const orderedPaths = [...NAMESPACE_PATHS.toSorted(), "tests/Feature/OrderTest.php"]
		const { files: selectedFiles } = selectInspectionFiles(toTestTreeEntries(orderedPaths.toReversed()), 1_000)
		expect(selectedFiles.map((selectedFile) => selectedFile.path)).toEqual(orderedPaths)
	})

	test("applies the folder rules to a folder in lower case, to generated code, to fixtures and to other languages", () => {
		const excludedPaths = [
			"build/tools.php",
			"examples/basic.php",
			"vendor/autoload.php",
			"app/Generated/OrderClient.php",
			"tests/Fixtures/BrokenOrder.php",
			"src/Build/plan.ts",
		]
		expectSelectedPaths([...excludedPaths, "app/Order.php"], ["app/Order.php"])
	})
})

describe("Drupal's PHP files", () => {
	const modulePaths = [
		"modules/shop/shop.info.yml",
		"modules/shop/shop.module",
		"modules/shop/shop.install",
		"modules/shop/includes/shop.pages.inc",
	]

	test("reads them in and below a folder with an info file", () => {
		for (const inspectionKind of ["performance", "security", "quality"] as const) {
			expect(toSelectedPaths(inspectionKind, modulePaths)).toEqual(modulePaths)
		}
		// expect PHP source and no info file in a read of Tech Stack
		expect(toSelectedPaths("upgrades", modulePaths)).toEqual(modulePaths.slice(1))
	})

	test("leaves the same endings out anywhere else", () => {
		expectSelectedPaths(["lib/tables.inc", "drivers/net.module", "lib/Order.php"], ["lib/Order.php"])
		// admit no file beside the folder of an extension's info file
		expect(toSelectedPaths("quality", ["modules/shop/shop.info.yml", "modules/tables.inc"])).toEqual([
			"modules/shop/shop.info.yml",
		])
	})

	test("applies the test rule of PHP", () => {
		const testModulePath = "modules/shop/tests/modules/shop_test/shop_test.module"
		expect(isPhpTest(testModulePath)).toBe(true)
		expect(toSelectedPaths("performance", [...modulePaths, testModulePath])).toEqual(modulePaths)
		expect(toSelectedPaths("security", [...modulePaths, testModulePath])).toEqual([...modulePaths, testModulePath])
	})
})

describe("PHP tests", () => {
	test("leaves tests out for Performance and Tech Stack and keeps them for Quality and Security", () => {
		const filePaths = [...PRODUCTION_PATHS, ...TEST_PATHS]
		for (const inspectionKind of inspectionKinds) {
			const shouldReadTests = inspectionKind === "quality" || inspectionKind === "security"
			expect(toSelectedPaths(inspectionKind, filePaths)).toEqual(shouldReadTests ? filePaths : PRODUCTION_PATHS)
		}
	})

	test("tells a test from a template, a file of another language and a name that only looks like a test", () => {
		expect(TEST_PATHS.filter((testPath) => !isPhpTest(testPath))).toEqual([])
		expect(TEST_PATHS.filter((testPath) => !isInspectionSupportPath(testPath))).toEqual([])
		expect(PRODUCTION_PATHS.filter(isInspectionSupportPath)).toEqual([])
		const nonTestPaths = ["resources/views/orderTest.blade.php", "tests/orders.py", "tests/views/order.twig"]
		expect([...PRODUCTION_PATHS, ...nonTestPaths].filter(isPhpTest)).toEqual([])
	})

	test("keeps the composer.json of a package that only tests use", () => {
		const filePaths = ["composer.json", "src/Order.php", "tests/composer.json", "tests/OrderTest.php"]
		expect(toSelectedPaths("upgrades", filePaths)).toEqual(["composer.json", "src/Order.php", "tests/composer.json"])
	})
})

describe("Composer projects in Tech Stack", () => {
	const projectPaths = ["shop/composer.json", "shop/composer.lock", "shop/src/Order.php", "shop/templates/a.html.twig"]

	test("offers a Composer project at the estimate and at the pin", async () => {
		expect(await measureTestTree("upgrades", projectPaths)).toMatchObject({
			supportsPackageChanges: true,
			unsupportedWorkspaces: [],
		})
		const treeEntries = toTestTreeEntries(projectPaths)
		const rootManifestPaths = findRootManifestPaths(projectPaths, treeEntries)
		expect(rootManifestPaths).toEqual(["shop/composer.json"])
		expect(hasSupportedWorkspace(projectPaths, rootManifestPaths, treeEntries)).toBe(true)
	})

	test("keeps the composer.json of the nearest folder above a picked folder's PHP files", async () => {
		// the root project governs app, and the project below packages has a lock of its own
		const filePaths = [
			"composer.json",
			"composer.lock",
			"app/Order.php",
			"packages/billing/composer.json",
			"packages/billing/src/Bill.php",
			"packages/billing/composer.lock",
		]
		const treeEntries = toTestTreeEntries(filePaths)
		const listModulePaths = (modulePath: string): string[] =>
			toInspectableFiles({
				treeEntries,
				inspectionKind: "upgrades",
				modulePaths: [modulePath],
				memberPaths: [],
			}).files.map((selectedFile) => selectedFile.path)
		expect(listModulePaths("app")).toEqual(["composer.json", "app/Order.php"])
		expect(listModulePaths("packages")).toEqual(filePaths.slice(3, 5))
		expect(await measureTestTree("upgrades", filePaths, ["app"])).toMatchObject({ supportsPackageChanges: true })

		// keep the composer.json above a member of an npm workspace too
		const memberSelection = toInspectableFiles({
			treeEntries,
			inspectionKind: "upgrades",
			modulePaths: ["app"],
			memberPaths: ["app", "web"],
		})
		expect(memberSelection.files.map((selectedFile) => selectedFile.path)).toEqual(["composer.json", "app/Order.php"])
	})

	test("keeps each composer.json up to the first with a lock for a picked module that has none", () => {
		// the module's own composer.json names its classes, and the shop installs the packages
		const filePaths = [
			"composer.json",
			"shop/composer.json",
			"shop/composer.lock",
			"shop/modules/blog/composer.json",
			"shop/modules/blog/src/Post.php",
		]
		const listRootManifests = (treePaths: string[]): string[] =>
			findRootManifestPaths(["shop/modules/blog/src/Post.php"], toTestTreeEntries(treePaths))
		expect(listRootManifests(filePaths)).toEqual(["shop/modules/blog/composer.json", "shop/composer.json"])

		// return the nearest composer.json alone if no folder above has a lock
		const pathsWithoutLocks = filePaths.filter((filePath) => !filePath.endsWith(".lock"))
		expect(listRootManifests(pathsWithoutLocks)).toEqual(["shop/modules/blog/composer.json"])
	})

	test("refuses PHP source that no composer.json governs", async () => {
		// expect no workspace from a lock, from a template or from the composer.json of a sibling
		for (const filePaths of [
			["theme/functions.php"],
			["theme/composer.lock", "theme/functions.php"],
			["billing/composer.json", "theme/functions.php"],
		]) {
			expect(await measureTestTree("upgrades", filePaths)).toMatchObject({
				supportsPackageChanges: false,
				unsupportedWorkspaces: ["theme"],
			})
		}
		const templatePaths = ["composer.json", "resources/views/order.blade.php", "templates/order.html.twig"]
		expect(await measureTestTree("upgrades", templatePaths)).toMatchObject({ supportsPackageChanges: false })
		expect(findPackageManifestPath("resources/views/order.blade.php", new Set(["composer.json"]))).toBeUndefined()
	})

	test("reads the lock as metadata beside a selected composer.json alone", () => {
		expect(toSelectedPaths("upgrades", projectPaths)).toEqual(["shop/composer.json", "shop/src/Order.php"])
		for (const inspectionKind of ["performance", "security", "quality"] as const) {
			expect(toSelectedPaths(inspectionKind, projectPaths)).not.toContain("shop/composer.lock")
		}

		// leave out a lock beside no selected composer.json, and count one over the metadata size limit as a gap
		const snapshotFiles = new Map([
			["shop/composer.json", ""],
			["shop/src/Order.php", ""],
		])
		const lockEntries = [
			{ path: "shop/composer.lock", size: 1_500_000 },
			{ path: "tools/composer.lock", size: 10 },
			{ path: "composer.lock", size: 10 },
		]
		expect(selectPackageMetadata(lockEntries, snapshotFiles, [])).toEqual({
			paths: ["shop/composer.lock"],
			packageMetadataGaps: [],
		})
		const oversizedLock = { path: "shop/composer.lock", size: 2_000_000 }
		expect(selectPackageMetadata([oversizedLock], snapshotFiles, []).packageMetadataGaps).toEqual([
			{ filePath: "shop/composer.lock", packageCoverageReason: "The file exceeds the metadata size limit." },
		])
	})
})
