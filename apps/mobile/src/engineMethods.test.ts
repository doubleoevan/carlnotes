// the code that the app runs uses no method that its JavaScript engine lacks. Bun has them all, so no other test fails
import { expect, test } from "bun:test"
import { join } from "node:path"

// the folders with code that reaches the app
const SOURCE_PATTERNS = [
	"packages/contracts/**/*.{ts,tsx}",
	"packages/client/**/*.{ts,tsx}",
	"packages/core/**/*.{ts,tsx}",
	"packages/nightshift/**/*.{ts,tsx}",
	"apps/mobile/{app,src}/**/*.{ts,tsx}",
]
const MISSING_METHOD_PATTERN = /\.(?:toSorted|toReversed|toSpliced)\(|\b(?:Map|Object)\.groupBy\(|\bIntl\.ListFormat\(/

test("the app and the packages that it imports use no method that its engine lacks", async () => {
	const repositoryFolder = join(import.meta.dir, "../../..")
	const sourcePaths = SOURCE_PATTERNS.flatMap((sourcePattern) => [
		...new Bun.Glob(sourcePattern).scanSync({ cwd: repositoryFolder, absolute: true }),
	]).filter((sourcePath) => !/\/node_modules\/|\.(?:test|stories)\.tsx?$/.test(sourcePath))

	// name each file with such a call
	const sourceTexts = await Promise.all(sourcePaths.map((sourcePath) => Bun.file(sourcePath).text()))
	expect(sourcePaths.length).toBeGreaterThan(500)
	expect(sourcePaths.filter((_, index) => MISSING_METHOD_PATTERN.test(sourceTexts[index] ?? ""))).toEqual([])
})
