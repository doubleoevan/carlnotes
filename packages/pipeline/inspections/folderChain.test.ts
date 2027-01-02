// check how the folders above a list of folders are collected
import { expect, test } from "bun:test"
import { listFoldersAbove } from "./folderChain"

test("lists each folder and every folder above it once", () => {
	const foldersAbove = listFoldersAbove(["engines/billing/app", "engines/billing", "engines/rates", "."])
	expect([...foldersAbove]).toEqual(["engines/billing/app", "engines/billing", "engines", ".", "engines/rates"])
	expect(listFoldersAbove([])).toEqual(new Set())
})

test("a last folder ends the walk, and each folder is checked once", () => {
	const checkedFolders: string[] = []
	const foldersAbove = listFoldersAbove(["server/app/a", "server/app/b", "web"], (folderPath) => {
		checkedFolders.push(folderPath)
		return folderPath === "server"
	})

	// expect no folder above the last folder, and one check of each folder
	expect([...foldersAbove]).toEqual(["server/app/a", "server/app", "server", "server/app/b", "web", "."])
	expect(checkedFolders).toEqual([...foldersAbove])
})

test("lists the folders above 40,000 deep folders with little work", () => {
	const deepFolder = Array.from({ length: 97 }, (_, folderDepth) => `${folderDepth}`.padStart(40, "a")).join("/")
	const deepFolders = Array.from({ length: 40_000 }, (_, folderIndex) => `${deepFolder}/${folderIndex}`)
	const startedAt = performance.now()
	expect(listFoldersAbove(deepFolders).size).toBe(40_000 + 98)
	expect(performance.now() - startedAt).toBeLessThan(1_000)
})
