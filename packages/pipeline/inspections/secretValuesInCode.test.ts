// the names, texts and code that a setting with a secret's name can have as its value. a value that counts as a secret is
// hidden in every file, so each of these would hide code that an inspection has to read
import { expect, test } from "bun:test"
import { findSecretValues } from "./secretValues"

test.each([
	// the name of a column, of a feature, of a class and of an event
	["src/SchoolYear.php", "private static $primaryKey = 'schoolYearTermID';"],
	["src/Features.php", "const FEATURE_PORTAL_PASSWORD = 'portal_password';"],
	["src/Hashes.cs", 'const string EntryKey = "performingUserOfEntry";'],
	["src/upload.js", 'const callbacks = [{ key: "_updateFilesUploadProgress" }]'],
	["src/Maps.cs", 'const string MapsKeySetting = "ClinicMapsAPIKey";'],
	["test/host_test.rb", "host.password_hash = 'SHA512'"],
	// the start of a storage key, a web path, a registry path and a GUID of zeros
	["src/Cache.php", "const CACHE_KEY = 'library:loans:by-day:v1.1:';"],
	["src/share.rb", 'access_token_path: "/api/rest/v1/oauth/access_token/"'],
	["src/Service.cs", 'const string RegistryKeyPath = @"SOFTWARE\\Clinic\\Service";'],
	["db/reset.sql", "SET PasswordResetGuid = '00000000-0000-0000-0000-000000000000';"],
	// the rules of a field and the type of a column
	["src/LoginRequest.php", "return ['password' => 'sometimes|nullable|min:8'];"],
	["db/create_messages.rb", 'token: "varchar(255) DEFAULT NULL",'],
	["src/schema.ts", "\taccessToken: DefaultTextColumn<{\n\t\tisNullable: true\n"],
	// a variable, a call, a list's element and the code between two texts
	["src/reset.php", `$newHash = toHash($text);\n$sql = "update readers set password = '$newHash'";`],
	["views/login.blade.php", '<x-login :password="$page->credentials()->offersPassword()" />'],
	["config/database.yml", "<%\n  mysql_password = ENV[mysql_password_name]\n%>"],
	["src/Install.php", "$lines = ['DB_PASSWORD='.config('database.password').'', 'DB_PORT=3306'];"],
	// a type, also after a comment with an apostrophe
	["src/account.ts", "/** The reader's account. */\ntype Account = {\n\tpassword: string\n\ttoken: SessionToken\n}"],
	// a type after a regular expression with a quote
	["src/sites.ts", 'const quotePattern = /[("]/g\ntype Sites = {\n\tsiteKeys: ReadonlySet<string>\n}'],
	// a query and a part of a page, whose checks need the text
	["src/invoices.php", `$sqlKeyRead = "SELECT title FROM invoices WHERE invoiceKey = " . $_GET["key"];`],
	["src/tokens.ts", 'const TOKEN_FILTER = " WHERE token = "'],
	["src/login.php", `$passwordField = "<input type='password' name='" . $_GET["field"];`],
	// the key of a row in a page of Vue and of Blazor
	["src/Loans.vue", `<li v-for="loan in loans" :key="'loan-row-' + loan.id">`],
	["src/Loans.vue", '<li v-for="loan in loans" v-bind:key="loan.id || loan.shelfNumber">'],
	["src/Loans.razor", '<LoanRow @key="(context.Id, loan.ShelfNumber)" />'],
	// an element of a list, a part of a text and the selector of an element
	["src/session.py", 'f"key=settings.api_tokens[self.token_id]"'],
	["src/session.py", 'request_key = "idempotency_key[0:-1]"'],
	["src/session.ts", 'const tokenSelector = "meta[name=library_token_id]"'],
	// names between bars
	["spec/access_spec.rb", 'SiteSetting.access_tokens = "library|reader_access_token"'],
	// a message and a text for people
	["src/account.ts", "return { passwordError: 'Not signed in yet' }"],
	["src/session.ts", 'const messages = { token_failed: "Could not open your session. Please try again." }'],
	["src/loans.ts", "const lateFee = { product_key: 'Late return of a book' }"],
	["src/oldPassword.test.ts", 'login({ oldPassword: "old password" })'],
	// a translation, by its folder or by its name
	["l10n/de.js", 'register({ "Set password": "Kennwort setzen" })'],
	["src/assets/langs/fr.json", '{ "password": "Mot de passe" }'],
	["src/languages/german.js", 'export default { password: "Kennwort" }'],
	["src/Localization/Core/sk.json", '{ "PasswordHelpText": "heslo pre pfx" }'],
	["src/redirect-i18n.ts", 'export const texts = { password: "Kennwort" }'],
])("leaves the value in %s readable: %s", (filePath, settingText) => {
	expect(findSecretValues(settingText, filePath)).toEqual([])
})

test.each([
	// a value that repeats its name in a setting, in one word, and without a word for a secret
	["docker-compose.yml", "MYSQL_ROOT_PASSWORD: root_password", "root_password"],
	["src/setup.ts", 'const wrongPassword = "wrongpassword"', "wrongpassword"],
	["src/setup.ts", 'const portalPassword = "portal"', "portal"],
	// a key that a person typed, as words in one piece and as a phrase
	["src/Startup.cs", 'const string SigningKey = "MySecretSigningKeyOfTheClinic";', "MySecretSigningKeyOfTheClinic"],
	["src/session.ts", 'const jwtKey = "correct horse battery staple"', "correct horse battery staple"],
	["appsettings.json", '{ "Jwt": { "Key": "This is my very long secret key" } }', "This is my very long secret key"],
	// a token after a word, under a name for a header
	["src/api.ts", 'const TOKEN_HEADER = "Token 1f9b44a09c62bc8fe4d1"', "Token 1f9b44a09c62bc8fe4d1"],
	// a password in a text after a comment with an apostrophe
	["src/login.ts", "/* the reader's login */\nsend('user=anna&password=password123')", "password123"],
	// a password in a text after a regular expression with a quote
	["src/login.ts", `const quotePattern = /[("]/g\nsend("user=anna&password=password123")`, "password123"],
	["lib/login.rb", `is_quoted = name =~ /"/\nsend("user=anna&password=password123")`, "password123"],
	// a random key of letters alone, and a text in single quotes that starts like a variable of PHP
	["src/api.ts", 'const apiKey = "qWzRtYpLmNvBxGhKsDfJkQwZhTgBnMvC"', "qWzRtYpLmNvBxGhKsDfJkQwZhTgBnMvC"],
	["src/config.php", "return ['password' => '$ecret0fTheClinic'];", "$ecret0fTheClinic"],
	// a password with a sign before its letters, and one with the signs of a list, a rule, a name in braces or a page
	["db/seeds.rb", 'Reader.create!(password: "-letmein")', "-letmein"],
	["src/setup.ts", 'const password = "tR7[mKq92xVb"', "tR7[mKq92xVb"],
	["src/setup.ts", 'const password = "tr|mkq|vb"', "tr|mkq|vb"],
	["src/setup.ts", 'const password = "{Vq7tRz,mKx}"', "{Vq7tRz,mKx}"],
	["src/setup.ts", 'const password = "@kx(7tRz3m"', "@kx(7tRz3m"],
	// a key with dots in it
	["src/setup.ts", 'const apiKey = "k3Jd8sLq02mZx7Tb.p9Wc4vRn"', "k3Jd8sLq02mZx7Tb.p9Wc4vRn"],
])("still finds the secret in %s: %s", (filePath, settingText, secretValue) => {
	expect(findSecretValues(settingText, filePath)).toEqual([secretValue])
})

test.each([
	["a password in quotes", "password='$abcde';".repeat(11_000)],
	["a variable", `$${"a".repeat(200_000)}`],
	["words between bars", `$password = "${"a|".repeat(100_000)}"`],
	["words between dashes", `$cacheKey = "${"a-".repeat(100_000)}"`],
	["words with a capital", `$cacheKey = "${"aB".repeat(100_000)}"`],
	["arrows", `$password = "${"a->".repeat(66_000)}"`],
	["spaces", `$password = "${" ".repeat(200_000)}"`],
	["calls", `$token = "$a${"->b()".repeat(40_000)}!"`],
	["a path", `$password = "a/${"password".repeat(25_000)}!"`],
	["spaces in braces", `$password = "{${" ".repeat(200_000)}x"`],
	["commas in braces", `$password = "{${"a, ".repeat(66_000)}!"`],
	["a name", `$key${"crypt_".repeat(33_000)} = "a b c d e f g h"`],
	["a name with signs", `$${"auth_sign_".repeat(20_000)}key = "a b c d e f g h"`],
	["brackets", `$token = "a[${"b=".repeat(100_000)}"`],
	["classes that never end", `${"=/[".repeat(66_000)}\nsend("password=password123")`],
	["classes with a slash", `x = ${"[=/]".repeat(50_000)}\nsend("password=password123")`],
	["classes with a slash between texts", `x = ${`[=/]${"a".repeat(96)}`.repeat(2_000)}\nsend("password=password123")`],
])("reads 200 KB of %s in linear time", (_, longText) => {
	const startedAt = performance.now()
	findSecretValues(longText, "src/long.php")
	expect(performance.now() - startedAt).toBeLessThan(500)
})

test("reads a line with 27 calls in a value at once", () => {
	const startedAt = performance.now()
	findSecretValues(`token = "$a1${"->b()".repeat(27)}!"\n`.repeat(100), "src/calls.ts")
	expect(performance.now() - startedAt).toBeLessThan(500)
})

test.each(["<<A".repeat(66_000), `token: abcdefgh1\n<<${"A".repeat(199_000)}`, `<<~A\n${" ".repeat(199_000)}`])(
	"reads an open here document of Ruby in linear time",
	(craftedText) => {
		const startedAt = performance.now()
		findSecretValues(`${craftedText}\nDB_PASSWORD=abc123\n`, "lib/long.rb")
		expect(performance.now() - startedAt).toBeLessThan(500)
	},
)
