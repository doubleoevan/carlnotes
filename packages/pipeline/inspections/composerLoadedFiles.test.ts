import { expect, test } from "bun:test"
import { listComposerLoadedFiles } from "./composerLoadedFiles"

test("lists the selected files of both autoload sections from the project's folder", () => {
	const selectedFiles = new Map([
		[
			"shop/composer.json",
			JSON.stringify({
				autoload: { "psr-4": { "App\\": "app/" }, files: ["app/helpers.php", "./app/money.php", "app/missing.php"] },
				"autoload-dev": { files: ["tests/helpers.php"] },
			}),
		],
		["shop/app/helpers.php", "helpers"],
		["shop/app/money.php", "money"],
		["shop/tests/helpers.php", "test helpers"],
		["app/helpers.php", "the helpers of another project"],
	])
	expect([...listComposerLoadedFiles(selectedFiles)]).toEqual([
		["shop/app/helpers.php", "helpers"],
		["shop/app/money.php", "money"],
		["shop/tests/helpers.php", "test helpers"],
	])
})

test("reads nothing from a file with another shape", () => {
	for (const manifestText of [
		"not json",
		"[]",
		"null",
		"{}",
		'{"autoload": []}',
		'{"autoload": {"files": "helpers.php"}}',
		'{"autoload": {"files": [1]}}',
		'{"autoload": {"files": ["../../secrets.php"]}}',
	]) {
		const selectedFiles = new Map([
			["composer.json", manifestText],
			["helpers.php", "helpers"],
		])
		expect(listComposerLoadedFiles(selectedFiles).size).toBe(0)
	}
})

test("stops at the limit of the loaded text", () => {
	const longText = "a".repeat(1_500_000)
	const selectedFiles = new Map([
		["composer.json", JSON.stringify({ autoload: { files: ["first.php", "first.php", "second.php", "third.php"] } })],
		["first.php", longText],
		["second.php", longText],
		["third.php", "short"],
	])
	expect([...listComposerLoadedFiles(selectedFiles).keys()]).toEqual(["first.php", "third.php"])
})
