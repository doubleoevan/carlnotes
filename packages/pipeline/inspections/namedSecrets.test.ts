// check which secret values are plain words
import { describe, expect, test } from "bun:test"
import { isPlainWordSecret } from "./namedSecrets"

describe("isPlainWordSecret", () => {
	test.each(["admin", "LibraryCard", "library-card", "Library card", "POSTGRES", "DB ADMIN", "123456"])(
		"counts %s as a word that code can use for other things",
		(plainWord) => {
			expect(isPlainWordSecret(plainWord)).toBe(true)
		},
	)

	test.each(["Tr0ub4dor", "hunter2!", "library card reader", "libraryCardReader", "wzfqkdhtpynrgvxe", "1234567890"])(
		"counts %s as a value that only a secret has",
		(secretValue) => {
			expect(isPlainWordSecret(secretValue)).toBe(false)
		},
	)
})
