import { describe, expect, test } from "bun:test"
import { findSecretValues, redactInspectionModelFiles, redactSecretValues, toRedactedSecret } from "./secretValues"

// a provider key shaped like a live payment key, joined at run time so no key-shaped literal is in the source
const LIVE_PAYMENT_KEY = ["sk", "live", "51Hq8ZtLkPq2Vb7XmN3wRcY4"].join("_")

describe("findSecretValues", () => {
	test("keeps spaces and comment characters inside a quoted credential", () => {
		// Preserve a trailing comment and avoid crossing a line with an unmatched quote.
		const passwordPhrase = "two words # with ' punctuation"
		const settingsText = `PASSWORD="${passwordPhrase}" # retained\nother="unchanged"`
		expect(findSecretValues(settingsText)).toEqual([passwordPhrase])
		expect(redactSecretValues(settingsText)).toBe(
			`PASSWORD="${toRedactedSecret(passwordPhrase)}" # retained\nother="unchanged"`,
		)
		expect(findSecretValues('pwd="unfinished\nother="value"')).toEqual(["unfinished"])
	})
	test("finds provider keys and named secrets", () => {
		// a provider key, a high-entropy token and a password
		const sourceText = [
			`const PAYMENT_API_KEY = "${LIVE_PAYMENT_KEY}"`,
			`const sessionToken = "a8Fq2LpX9vRtZ3mWkQ7c"`,
			`const dbPassword = "hunter2!"`,
		].join("\n")
		expect(findSecretValues(sourceText)).toEqual([LIVE_PAYMENT_KEY, "a8Fq2LpX9vRtZ3mWkQ7c", "hunter2!"])
	})

	test("leaves placeholders, environment names, URLs and short values out", () => {
		// each value only shows where a secret goes
		const sourceText = [
			`PAYMENT_API_KEY=sk_test_placeholder`,
			`const apiKey = "your-api-key-here"`,
			`const keyName = "PAYMENT_API_KEY"`,
			`const tokenUrl = "https://example.com/oauth/token"`,
			`const cacheKey = "user:"`,
			`const secret = process.env.SECRET`,
		].join("\n")
		expect(findSecretValues(sourceText)).toEqual([])
	})

	test("finds settings, fallbacks, connection string passwords, web tokens and webhook secrets", () => {
		// each credential format, with the web token and the webhook secret joined at run time like the payment key
		const webToken = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dozjgNryP4J3jVmNHl0w5N"].join(".")
		const webhookSecret = ["whsec", "MfKQ9r2yCx8hT4Vb7nLw3ZpD"].join("_")
		const sourceText = [
			"JWT_SECRET=q7Vz2Lm9XcR4tB8wNk3PfH6y",
			"  POSTGRES_PASSWORD: s3cretPass",
			`const apiKey = process.env.API_KEY ?? "Zt8mQ2vL9xR4cW7kP3nB6yHf"`,
			`const url = "${["postgres://admin", "Tr0ub4dor@db.internal:5432/app"].join(":")}"`,
			`const authorization = "Bearer ${webToken}"`,
			`const signingSecret = "${webhookSecret}"`,
		].join("\n")
		expect(new Set(findSecretValues(sourceText))).toEqual(
			new Set([
				webToken,
				webhookSecret,
				"Zt8mQ2vL9xR4cW7kP3nB6yHf",
				"q7Vz2Lm9XcR4tB8wNk3PfH6y",
				"s3cretPass",
				"Tr0ub4dor",
			]),
		)
	})

	test("finds an AWS access key id and a bearer token", () => {
		// a key id of uppercase letters and digits, and a token in an Authorization header, joined at run time
		const accessKeyId = ["AKIA", "Q3ZT7V2LMX9RW4KD"].join("")
		const bearerToken = ["8f2a91c4", "d7e3b6a0"].join("")
		const sourceText = [`const accessKeyId = "${accessKeyId}"`, `const auth = "Bearer ${bearerToken}"`].join("\n")
		expect(findSecretValues(sourceText)).toEqual([accessKeyId, bearerToken])
	})

	test("leaves code values, templated settings and a connection string's password word out", () => {
		// a setting that reads another variable or calls a function, and connection strings that only show a password
		const sourceText = [
			"  DATABASE_PASSWORD: env.DATABASE_PASSWORD",
			`DB_PASSWORD=\${DB_PASSWORD}`,
			"  ADMIN_PASSWORD: readPassword()",
			`const url = "postgres://admin:password@localhost/app"`,
			`const template = "postgres://admin:<password>@host/app"`,
		].join("\n")
		expect(findSecretValues(sourceText)).toEqual([])
	})

	test("reads a long run of name characters in linear time", () => {
		// a 200 KB run of the word key, which a nested search would read in quadratic time
		const startedAt = performance.now()
		findSecretValues(`${"key".repeat(70_000)} = 1`)
		expect(performance.now() - startedAt).toBeLessThan(500)
	})

	test("leaves templates, storage keys and password autocomplete tokens out", () => {
		// a template with a value inside it, storage keys of joined words, and the password fields' autocomplete tokens
		const sourceText = [
			`const roomKey = \`join:\${roomId}:members\``,
			`const themeStorageKey = "carlnotes-theme-preference"`,
			`const draftKey = "carlnotes.topic.draft:v2"`,
			`const passwordAutocomplete = "current-password"`,
			`const newPassword = "new-password"`,
		].join("\n")
		expect(findSecretValues(sourceText)).toEqual([])
	})

	test("finds a private key block", () => {
		const privateKeyBlock = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----"
		expect(findSecretValues(`const key = \`${privateKeyBlock}\``)).toContain(privateKeyBlock)
	})

	test("reads a long run of token starts and unclosed key blocks once, and still finds the values after them", () => {
		// 200 KB of each crafted run, then a web token and a key block
		const webToken = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "SflKxwRJSMeKKF2QT4fwpMeJf36"].join(".")
		const privateKeyBlock = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----"
		const sourceText = `${"-eyJ".repeat(50_000)}\n${"-----BEGIN PRIVATE KEY-----\n".repeat(7_000)}${privateKeyBlock}\nconst t = "${webToken}"`

		// the scan ends far sooner than a backtracking pattern would, and still finds the token
		const startTime = performance.now()
		const secretValues = findSecretValues(sourceText)
		expect(performance.now() - startTime).toBeLessThan(200)
		expect(secretValues).toContain(webToken)
	})
})

describe("redactSecretValues", () => {
	test("keeps only the last four characters of each value", () => {
		// the key appears twice and both are replaced
		const paymentKey = LIVE_PAYMENT_KEY
		const redactedText = redactSecretValues(`charge(${paymentKey})\nlog("${paymentKey}")`)
		expect(redactedText).toBe(`charge(••••RcY4)\nlog("••••RcY4")`)
		expect(redactedText).not.toContain(paymentKey)
	})

	test("redacts a given value and leaves other code unchanged", () => {
		const sourceText = `db.query("select * from orders where id = " + request.query.id)`
		expect(redactSecretValues(sourceText)).toBe(sourceText)
		expect(redactSecretValues("token: abcdefghijklmnop", ["abcdefghijklmnop"])).toBe("token: ••••mnop")
	})

	test("redacts the given values and the secret-shaped values the text holds itself", () => {
		// a token shaped like a GitHub one, joined at run time too
		const sourceText = `Rotate abcdefghijklmnop and ${["ghp", "Zx8Lq2Wv9Rt4Yp7Nm3Kb"].join("_")}`
		expect(redactSecretValues(sourceText, ["abcdefghijklmnop"])).toBe("Rotate ••••mnop and ••••m3Kb")
	})

	test("shows the mark alone for short values and key blocks", () => {
		expect(toRedactedSecret("hunter2!")).toBe("••••")
		expect(toRedactedSecret("-----BEGIN PRIVATE KEY-----abc-----END PRIVATE KEY-----")).toBe("••••")
	})
})

test("a bare code identifier cannot mask its uses throughout the selection", () => {
	// Keep the same syntax in a settings file protected.
	const snapshotFiles = new Map([
		["auth.py", "password = hash_value"],
		["other.py", "print(hash_value)"],
		[".env", "password=barevalue"],
	])
	const redactedFiles = redactInspectionModelFiles("security", snapshotFiles)
	expect(redactedFiles.get("other.py")).toBe("print(hash_value)")
	expect(redactedFiles.get(".env")).not.toContain("barevalue")
})

test("unquoted source types and environment references stay visible across the selection", () => {
	const sourceFiles = new Map([
		["contracts.ts", "  accessToken: Promise<AuthenticationResult>\n  apiKey: process.env.OPENAI_API_KEY!"],
		["use.ts", "function complete(): Promise<AuthenticationResult> { return finish() }"],
		["usage.md", "  password: string"],
		["entry.astro", "  password: string"],
		["input.vue", "  password: string"],
		["doc.mdx", "  password: string"],
	])
	expect(redactInspectionModelFiles("security", sourceFiles)).toEqual(sourceFiles)
	// A setting or a quoted literal still needs masking.
	expect(findSecretValues("password: string", "settings.yml")).toEqual(["string"])
	expect(findSecretValues('password: "string"', "entry.ts")).toEqual(["string"])
})
