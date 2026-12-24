// check that the Security checks point at each form of a PHP secret and at the raw output of a template, that a prompt
// masks the value, and that the variables in a PHP text stay readable
import { expect, test } from "bun:test"
import { validateInspectionFindingCandidates } from "./inspectionStaticChecks"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { findSecretValues } from "./secretValues"
import { runTestSecurityChecks } from "./sourceReadTestFixtures"

const APPLICATION_KEY = "base64:k3J9xQ2mV7rT1bN8wL5pZ0sD4fG6hY2cE9uA1iO3qW0="
const SECRET_SETTING_VALUE = "a8f5f167f44f4964e6c998dee827110c"
// a random salt, which can hold the signs of a template
const WORDPRESS_SALT = "D&ovlU#|CvJ##uNq }bel+^MFtT&.b9{{vR]g%ixsXhGlRJ7q!h}XWdEC[BOKXss"

// each secret's line in a file, and the text of that file
function listSecretLines(snapshotFiles: Map<string, string>): Promise<string[]> {
	return runTestSecurityChecks(snapshotFiles).then((securityCandidates) =>
		securityCandidates
			.filter((securityCandidate) => securityCandidate.checkName === "secretShapedValue")
			.map((securityCandidate) => `${securityCandidate.path}:${securityCandidate.line}`),
	)
}

test("the secret check points at each form of a PHP secret, and no prompt holds the value", async () => {
	const snapshotFiles = new Map([
		[
			"config/database.php",
			"<?php\nreturn [\n    'username' => env('DB_USERNAME', 'shop'),\n    'password' => env('DB_PASSWORD', 'Tr0ub4dor'),\n];\n",
		],
		["config/app.php", `<?php\nreturn [\n    'key' => env('APP_KEY', '${APPLICATION_KEY}'),\n];\n`],
		["config/services.php", `<?php\nreturn ['mail' => ['key' => '${SECRET_SETTING_VALUE}']];\n`],
		[
			"src/Settings.php",
			"<?php\ndefine('DB_PASSWORD', 'Tr0ub4dor');\nclass Settings\n{\n    const DB_PASSWORD = 'Tr0ub4dor';\n    private string $password = 'Tr0ub4dor';\n}\n// a dollar sign after a backslash is one\n$dsn = \"mysql://shop:K3ttle\\$kit->9@db.internal/shop\";\n",
		],
		["wp-config.php", `<?php\ndefine( 'NONCE_SALT', '${WORDPRESS_SALT}' );\n`],
		["sites/default/settings.php", `<?php\n$settings['hash_salt'] = '${SECRET_SETTING_VALUE}';\n`],
		[".env", `APP_NAME=Shop\nAPP_KEY=${APPLICATION_KEY}\n`],
	])
	expect(await listSecretLines(snapshotFiles)).toEqual([
		"config/database.php:4",
		"config/app.php:3",
		"config/services.php:2",
		"src/Settings.php:2",
		"src/Settings.php:5",
		"src/Settings.php:6",
		"src/Settings.php:9",
		"wp-config.php:2",
		"sites/default/settings.php:2",
		".env:2",
	])

	// expect the mark in the value's place in a prompt of Security and of Performance, and the user's name as it is
	for (const inspectionKind of ["security", "performance"] as const) {
		const modelFiles = redactInspectionModelFiles({
			inspectionKind,
			selectionFiles: snapshotFiles,
			snapshotFiles,
			repository: PRIVATE_REPOSITORY,
		})
		const modelText = [...modelFiles.values()].join("\n")
		for (const secretValue of [APPLICATION_KEY, SECRET_SETTING_VALUE, WORDPRESS_SALT, "Tr0ub4dor", "K3ttle"]) {
			expect(modelText).not.toContain(secretValue)
		}
		expect(modelText).toContain("env('DB_USERNAME', 'shop')")
	}
})

test("a PHP setting that names no secret stays readable", async () => {
	const snapshotFiles = new Map([
		[
			"config/app.php",
			`<?php
return [
    'password' => env('DB_PASSWORD'),
    'rules' => ['password' => 'required|min:8', 'license_key' => 'required|string|min:20|max:64'],
    'hash' => ['password' => Hash::make($password)],
    'field' => ['key' => 'field_5f3c1a2b3c4d5', 'meta_key' => '_page_settings_2024_v2'],
];
`,
		],
		[
			"src/Settings.php",
			`<?php
define('DB_PASSWORD', getenv('DB_PASSWORD'));
define('AUTH_KEY', 'put your unique phrase here');
$cacheKey = "orders.{$cook->id}.latest.v2";
$tokenKey = "reset_token_$user->id";
$listKey = "orders-latest-$cookId";
$dsn = "mysql://$user:$dbPassword@$host/shop";
login(
    password: $user->password
);
`,
		],
		[
			"database/factories/UserFactory.php",
			"<?php\nreturn ['password' => '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi'];\n",
		],
		[".env.example", "APP_KEY=\nDB_PASSWORD=\n"],
	])
	expect(await listSecretLines(snapshotFiles)).toEqual([])
	expect(
		redactInspectionModelFiles({
			inspectionKind: "security",
			selectionFiles: snapshotFiles,
			snapshotFiles,
			repository: PRIVATE_REPOSITORY,
		}),
	).toEqual(snapshotFiles)
})

test.each([
	// PHP fills no variable into a text in single quotes, and no constant into any text
	["app.php", "$dbPassword = '$uperPassword';", "$uperPassword"],
	["app.php", "$password = 'kettle->Pass9';", "kettle->Pass9"],
	["app.php", '$password = "kettle::Pass9";', "kettle::Pass9"],
	["app.php", "$apiToken = 'live-$a8Fj2kQ9zLmN4pR7';", "live-$a8Fj2kQ9zLmN4pR7"],
	["app.php", "$url = 'postgres://app:$uperPassword@db.internal/app';", "$uperPassword"],
	// another language has none of PHP's variables
	["app.py", 'DB_PASSWORD = "$uperPassword"', "$uperPassword"],
	["compose.yml", "password: kettle::lid99", "kettle::lid99"],
	[".env", "DATABASE_URL=postgres://app:$uperPassword@db.internal/app", "$uperPassword"],
])("a password that only looks like a PHP variable is found in %s: %s", (filePath, settingText, secretValue) => {
	expect(findSecretValues(settingText, filePath)).toEqual([secretValue])
})

test.each([
	'$dsn = "mysql://$user:$dbPassword@$host/shop";',
	'$dsn = "mysql://$user:$this->password@$host/shop";',
	// a text in single quotes inside one in double quotes, with a name before the whole text and without one
	`$sql = "UPDATE users SET password='$newPassword' WHERE id=$id";`,
	`pg_connect("host='$host' password='$db_pass'");`,
	`$database->exec("SET password='{$user->password}'");`,
	"'key' => \"orders-latest-$cookId-2024\",",
	// a member of a class on a line of its own, below an apostrophe in a comment
	"/** Don't log this. */\nlogin(\n    password: self::PASSWORD_9\n);",
	"login(\n    password: $this->config?->password\n);",
])("a variable that PHP fills in stays readable: %s", (phpText) => {
	expect(findSecretValues(phpText, "app.php")).toEqual([])
})

test("a lead says whether its value comes straight from a request", async () => {
	const snapshotFiles = new Map([
		[
			"search.php",
			"<?php\n$connection->query('select * from orders order by ' . $_GET['sort']);\n$connection->query('select * from orders order by ' . $sort);\n",
		],
	])
	const queryCandidate = {
		subject: "injection",
		path: "search.php",
		checkName: "rawQuery",
		checkObservation: "PHP query",
	} as const
	expect(await runTestSecurityChecks(snapshotFiles)).toEqual([
		{ ...queryCandidate, line: 2, hasRequestData: true },
		{ ...queryCandidate, line: 3 },
	])
})

test("the raw output of a template is a complete lead of the injection subject", async () => {
	const snapshotFiles = new Map([
		["resources/views/recipes/show.blade.php", "<h1>{{ $recipe->title }}</h1>\n<div>{!! $recipe->story !!}</div>\n"],
		["templates/recipe.html.twig", "<div>{{ recipe.story|raw }}</div>\n"],
	])
	const securityCandidates = await runTestSecurityChecks(snapshotFiles)
	expect(securityCandidates).toEqual([
		{
			subject: "injection",
			path: "resources/views/recipes/show.blade.php",
			line: 2,
			checkName: "rawHtml",
			checkObservation: "template output that is not escaped",
		},
		{
			subject: "injection",
			path: "templates/recipe.html.twig",
			line: 1,
			checkName: "rawHtml",
			checkObservation: "template output that is not escaped",
		},
	])

	// expect the validation to pass. one lead with no observation would make it refuse every lead
	expect(() => validateInspectionFindingCandidates(snapshotFiles, securityCandidates)).not.toThrow()
})
