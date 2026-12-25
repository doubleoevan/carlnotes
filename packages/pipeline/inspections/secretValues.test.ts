import { describe, expect, test } from "bun:test"
import { findSecretValues, maskSourceSecret, redactSecretValues, toRedactedSecret } from "./secretValues"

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

	test("finds a connection string's password that holds a quote", () => {
		// join each connection string at run time so no password-shaped literal is in the source
		const toConnectionText = (password: string): string => ["postgres://admin", `${password}@db.internal/app`].join(":")
		// the other quote and an escaped quote inside a literal, each before a letter, before a sign and before the @
		const quotedPasswords: [string, string][] = [
			[`const url = "${toConnectionText("Tr0ub4'dor")}"`, "Tr0ub4'dor"],
			[`const url = '${toConnectionText('Tr0ub4"$dor')}'`, 'Tr0ub4"$dor'],
			[`const url = "${toConnectionText("Tr0ub4dor'")}"`, "Tr0ub4dor'"],
			[`const url = "jdbc:${toConnectionText('Tr0ub4\\"dor')}"`, 'Tr0ub4\\"dor'],
			[`const url = "${toConnectionText('Tr0ub4dor\\"')}"`, 'Tr0ub4dor\\"'],
			// Rust raw strings, which end only at a quote with their hashes
			[`let url = r#"${toConnectionText('Tr0ub4"dor')}"#;`, 'Tr0ub4"dor'],
			[`let url = r##"${toConnectionText('Tr0ub4"#dor')}"##;`, 'Tr0ub4"#dor'],
			// an apostrophe earlier in the literal, and one on each side
			[`const note = "the app's url: ${toConnectionText("Tr0ub4'dor")}"`, "Tr0ub4'dor"],
			[`const note = "can't reach ${toConnectionText("Tr0ub4'dor")}'s tables"`, "Tr0ub4'dor"],
			// a line with no quote before the connection string
			[`DATABASE_URL=${toConnectionText("Tr0ub4'dor")}`, "Tr0ub4'dor"],
			[`DATABASE_URL=${toConnectionText('Tr0ub4dor"')}`, 'Tr0ub4dor"'],
		]
		for (const [connectionLine, password] of quotedPasswords) {
			expect(findSecretValues(connectionLine)).toEqual([password])
		}
	})

	test("finds a connection string's password that ends in a brace and leaves a placeholder out", () => {
		// join each connection string at run time so no password-shaped literal is in the source
		const toConnectionText = (password: string): string =>
			["DATABASE_URL=postgres://orders", `${password}@db/orders`].join(":")
		expect(findSecretValues(toConnectionText("Tr0ub4dor}"))).toEqual(["Tr0ub4dor}"])
		expect(findSecretValues(toConnectionText("Tr0{4}dor"))).toEqual(["Tr0{4}dor"])

		// read the text of a C# string that takes its values between braces
		expect(findSecretValues('$"mssql://{user:uri}:{password:uri}@{host}"')).toEqual([])
		expect(findSecretValues(['$"mssql://{user:uri}', 'Tr0ub4dor@{host}"'].join(":"))).toEqual(["Tr0ub4dor"])
	})

	test("finds a SendGrid key and leaves a namespace that starts like one out", () => {
		// join the key at run time so that no scanner takes the source for a leak
		const sendGridKey = ["SG", "k9Jq2vLw8zRt4XbN6mPs1c", "Hd7fGy3aQek9Jq2vLw8zRt4XbN6mPs1cHd7fGy3aQe"].join(".")
		expect(findSecretValues(`new SendGridClient("${sendGridKey}")`)).toEqual([sendGridKey])
		expect(findSecretValues("using SG.Infrastructure.Services.Notifications;")).toEqual([])
	})

	test("finds no password in the code that joins two quoted parts of a connection string", () => {
		// each password's place holds a closing quote, code and an opening quote. the last two lines are JSON inside a
		// string and inside a string of that string, where an escaped quote ends a url with a port
		const joinedLines = [
			"const url = 'postgres://admin:'+adminPassword+'@db.internal/app'",
			'url := "postgres://admin:"+adminPassword+"@db.internal/app"',
			'url = "jdbc:postgres://admin:"if(isLocal)else"replica@db.internal/app"',
			'const settings = "{\\"url\\":\\"postgres://db:5432\\",\\"owner\\":\\"admin@db.internal\\"}"',
			'const settings = "{\\\\"url\\\\":\\\\"postgres://db:5432\\\\",\\\\"owner\\\\":\\\\"admin@db.internal\\\\"}"',
		]
		expect(joinedLines.flatMap((joinedLine) => findSecretValues(joinedLine))).toEqual([])
	})

	test("finds a credential in a declaration with a type", () => {
		// a constant, a static, bytes and a value on the next line in Rust, then Go, TypeScript and Python
		const accessToken = "a8Fq2LpX9vRtZ3mWkQ7c"
		const typedDeclarations = [
			`const API_KEY: &str = "${accessToken}";`,
			`pub static API_KEY: &'static str =\n    "${accessToken}";`,
			`const JWT_SECRET: &[u8; 20] = b"${accessToken}";`,
			`const JWT_SECRET: [u8; 20] = *b"${accessToken}";`,
			`let api_key: Option<String> = Some("${accessToken}".to_string());`,
			`let api_key: Secret<String> = Secret::new(String::from("${accessToken}"));`,
			`const apiKey string = "${accessToken}"`,
			`private apiKey: string | undefined = "${accessToken}"`,
			`API_KEY: str | None = "${accessToken}"`,
			`API_KEY: bytes = b"${accessToken}"`,
			`API_KEY: Final = "${accessToken}"`,
			`api_key: SecretStr = SecretStr("${accessToken}")`,
		]
		for (const typedDeclaration of typedDeclarations) {
			expect(findSecretValues(typedDeclaration)).toEqual([accessToken])
		}
	})

	test("finds a credential in Rust's string forms, in its fallbacks and in Go's short declaration", () => {
		// a password is a secret by its name alone, so each literal is short
		const passwordForms: [string, string][] = [
			['let password = String::from("hunter2!");', "hunter2!"],
			['password: Some("hunter2!".into()),', "hunter2!"],
			['let password = r"hunter2!";', "hunter2!"],
			['let password = r#"hunter"2"!"#;', 'hunter"2"!'],
			[String.raw`let password = r"hunter\2!";`, String.raw`hunter\2!`],
			[String.raw`let password = r"hunter\!2";`, String.raw`hunter\!2`],
			[String.raw`let password = r"depot\hunter2";`, String.raw`depot\hunter2`],
			['env::var("DB_PASSWORD").unwrap_or("hunter2!".into())', "hunter2!"],
			['env::var("DB_PASSWORD")\n    .unwrap_or_else(|_| "hunter2!".to_string())', "hunter2!"],
			['dbPassword := "hunter2!"', "hunter2!"],
		]
		for (const [passwordForm, password] of passwordForms) {
			expect(findSecretValues(passwordForm)).toEqual([password])
		}
	})

	test("finds a credential under a name in brackets", () => {
		// a dictionary or an environment gets the value, an object holds it, or it is a fallback
		const bracketedNames = [
			`app.config['DB_PASSWORD'] = 'hunter2!'`,
			`process.env["DB_PASSWORD"] ??= "hunter2!"`,
			`const settings = { ["DB_PASSWORD"]: "hunter2!" }`,
			`connect(process.env["DB_PASSWORD"] || "hunter2!")`,
		]
		for (const bracketedName of bracketedNames) {
			expect(findSecretValues(bracketedName)).toEqual(["hunter2!"])
		}
	})

	test("finds a credential in a setting inside another literal", () => {
		// the outer name says nothing of a secret, in a plain string, in Rust's forms, in Go and in a string of JSON
		const settingsText = "host=db password='hunter2!' port=5432"
		const outerForms = [
			`const settings = "${settingsText}"`,
			`const SETTINGS: &str = "${settingsText}";`,
			`let settings = String::from("${settingsText}");`,
			`let settings = r#"{"password": "hunter2!"}"#;`,
			`env::var("SETTINGS").unwrap_or("${settingsText}")`,
			`settings := "${settingsText}"`,
			String.raw`let settings = "{\"user\": \"admin\", \"password\": \"hunter2!\"}";`,
		]
		for (const outerForm of outerForms) {
			expect(findSecretValues(outerForm)).toEqual(["hunter2!"])
		}
	})

	test("hides a credential inside another literal as its file writes it", () => {
		// an escaped quote in the credential, in a raw string, in a string of JSON and in a string of that string
		const settingsLines: [string, string][] = [
			[String.raw`let settings = r#"password='hunter\"2!'"#;`, String.raw`hunter\"2!`],
			[String.raw`send("{\"password\": \"hunter\\\"2!\"}")`, String.raw`hunter\\\"2!`],
			[String.raw`send("{\"body\": \"{\\\"password\\\": \\\"hunter2!\\\"}\"}")`, "hunter2!"],
		]
		for (const [settingsLine, credential] of settingsLines) {
			expect(findSecretValues(settingsLine)).toEqual([credential])
			expect(redactSecretValues(settingsLine)).toBe(settingsLine.replace(credential, toRedactedSecret(credential)))
		}
	})

	test("leaves the code between two literals out", () => {
		// the first literal ends in a secret's name and a sign, so its closing quote opens no value
		expect(findSecretValues('const cookies = "session_token=" + tokenFromRequest + "; path=/"')).toEqual([])
	})

	test("leaves a typed name with no credential out", () => {
		// a header's name, a type with no value, lifetimes that look like quotes, another parameter's default text, and a
		// comparison
		const sourceText = [
			'const TOKEN_HEADER: &str = "x-request-token-id";',
			"struct Login { password: String, label: &'static str }",
			"fn visit<'doc>(key: &'doc str, node: &'doc str) {}",
			'function show(token: string, label: string = "Some default label text") {}',
			'if password == "hunter2!" {}',
		].join("\n")
		expect(findSecretValues(sourceText, "src/login.rs")).toEqual([])
	})

	test("finds a passphrase and an authorization header, which start the way a sentence does", () => {
		// encode the header's credential at run time so no credential is in the source
		const authorizationHeader = `Basic ${btoa("vienna:hunter2!")}`
		expect(authorizationHeader).toMatch(/^Basic [a-z]/)
		expect(findSecretValues(`const API_KEY = "${authorizationHeader}"`)).toEqual([authorizationHeader])

		// a token after a word that a message starts with too, with digits or with letters alone
		const tokens = ["1f9b44a09c62bc8fe4d1".repeat(2), "KqWzRtYpLmNvBxGh".concat("sDfJkQwZ")]
		for (const token of tokens) {
			expect(findSecretValues(`API_TOKEN = "Token ${token}"`)).toEqual([`Token ${token}`])
		}

		// four words that are a password
		expect(findSecretValues(`const PASSWORD = "Correct monkey battery staple"`)).toEqual([
			"Correct monkey battery staple",
		])
	})

	test("leaves a Windows path, a regular expression, a message and a repeated name out", () => {
		// raw strings, a pattern in a plain string, messages about a password, and an enum with its compiled form
		const codeLines = [
			String.raw`let key = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion";`,
			String.raw`let password_file = r"C:\ProgramData\app\login.txt";`,
			String.raw`let api_key_path = r"C:\production-credentials.pem";`,
			String.raw`password_regex = r"^(?=.*\d)(?=.*\W).{8,}$"`,
			`const TOKEN_PATTERN: &str = r#"^"?[a-zA-Z0-9]{20,40}"?$"#;`,
			`const tokenPattern = "^[a-f0-9]{32,64}$"`,
			`errors["password"] = "Password is required"`,
			`const passwordTitle = "Reset Your Password"`,
			`const messages = { invalidPassword: "Invalid email or password" }`,
			`const messages = { missingToken: "Set the CARLNOTES_API_KEY first" }`,
			`	ClientSecretBasic = "ClientSecretBasic",`,
			`	Method["ClientSecretBasic"] = "ClientSecretBasic"`,
		]
		expect(codeLines.flatMap((codeLine) => findSecretValues(codeLine))).toEqual([])
	})

	test("leaves the placeholders that code fills in out", () => {
		// a Rust format string, a Python one that reads a setting, and Ruby's form of it. then a setting in a format
		// string, cache keys that Python and Ruby fill in, and a property that a React element reads
		const formatStrings = [
			'let url = format!("postgres://{user}:{password}@{host}/app");',
			`url = f"postgresql://{user}:{os.environ['DB_PASSWORD']}@{host}/app"`,
			`url = "postgres://admin:#{ENV['DB_PASSWORD']}@db.internal/app"`,
			`let settings = format!("host={host} password='{password}'");`,
			`cache_key = f"topic:{topic_id}:findings:{page}"`,
			'@cache_key ||= "topic_findings_#{object_id}"',
			"\tkey={topicFinding.findingId}",
		]
		expect(formatStrings.flatMap((formatString) => findSecretValues(formatString))).toEqual([])

		// a shell script's variables, in a setting, in a connection string and in a string of JSON
		const shellLines = [
			"PASSWORD=$DB_PASSWORD",
			`DATABASE_URL="${["postgres://admin", "$DB_PASSWORD@db.internal/app"].join(":")}"`,
			String.raw`curl -d "{\"password\": \"$ADMIN_PASSWORD\", \"pwd\": \"$password\"}" "$LOGIN_URL"`,
		]
		expect(shellLines.flatMap((shellLine) => findSecretValues(shellLine))).toEqual([])

		// a JSON text in braces holds its credential itself
		const settingsLine = `DB_CREDENTIALS='{"username":"admin","password":"hunter2!"}'`
		expect(findSecretValues(settingsLine)).toContain("hunter2!")
	})

	test("leaves the word password out, so the code that checks passwords stays readable", () => {
		// a form field's name and a local database's setting give the word as a value
		const sourceText = [
			'pub const PASSWORD_FIELD: &str = "password";',
			'const passwordLabel = "Password"',
			"  POSTGRES_PASSWORD: password",
			"struct Login { password: String }",
			"fn verify_password(login: &Login) {}",
		].join("\n")
		expect(redactSecretValues(sourceText)).toBe(sourceText)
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

	test("leaves a path with double colons out and keeps a setting with one colon", () => {
		// a Rust variant and a function that start with a secret's word
		const pathText = "\tToken::RecursivePrefix\n\tpassword::verify_hash\n"
		expect(findSecretValues(pathText)).toEqual([])
		// a value can start with a colon of its own
		expect(findSecretValues("TOKEN: a8Fq2LpX9vRtZ3mWkQ7c\nPASSWORD=:hunter2!\n")).toEqual([
			"a8Fq2LpX9vRtZ3mWkQ7c",
			":hunter2!",
		])
	})

	test("reads a long run of name characters in linear time", () => {
		// a 200 KB run of the word key, which a nested search would read in quadratic time
		const startedAt = performance.now()
		findSecretValues(`${"key".repeat(70_000)} = 1`)
		expect(performance.now() - startedAt).toBeLessThan(500)
	})

	test.each(['key=r#"x', 'key:\\"x'])(
		"reads a line of literals like %s that never end in linear time",
		(literalStart) => {
			// 200 KB of literal starts, which a search to the end of the line would read in quadratic time
			const startedAt = performance.now()
			findSecretValues(literalStart.repeat(25_000))
			expect(performance.now() - startedAt).toBeLessThan(500)
		},
	)

	test("finds a password in a connection string whose colons a properties file escapes", () => {
		// join the connection string at run time so no password-shaped literal is in the source
		const connectionStart = "spring.datasource.url=jdbc\\:postgresql\\://app\\"
		const connectionLine = [connectionStart, "Tr0ub4dor@db.internal/app"].join(":")
		expect(findSecretValues(connectionLine, "application.properties")).toEqual(["Tr0ub4dor"])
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

	test("adds no line for a value that ends with a line break", () => {
		const tokenValue = "a8Fq2LpX9vRt\nZ3mWkQ7\n"
		expect(maskSourceSecret(tokenValue)).toBe("••••kQ7\n••••kQ7\n")
	})

	test("shows the mark alone for short values and key blocks", () => {
		expect(toRedactedSecret("hunter2!")).toBe("••••")
		expect(toRedactedSecret("-----BEGIN PRIVATE KEY-----abc-----END PRIVATE KEY-----")).toBe("••••")
	})
})
