// tests of toModelPackageTexts: each form of an address, credentials, versions, public hosts and the lines that stay
import { describe, expect, test } from "bun:test"
import { type PackageRepository, toModelPackageTexts } from "./dependencyAddresses"
import {
	NEXUS_PLACEHOLDER,
	PRIVATE_REPOSITORY,
	PUBLIC_REPOSITORY,
	toHostPlaceholder,
	toPathPlaceholder,
} from "./packageRepositoryTestFixtures"
import { ADDRESS_MASK } from "./packageServerAddress"

// 24 characters in the shape of a feed's key, joined at run time so no token-shaped literal is in the source
const FEED_KEY = ["aB3dE5gH7jK9", "mN1pQ4rS6tU8"].join("")

describe("a private repository's address", () => {
	test.each([
		[
			"http://nexus.acme.example:8081/repository/releases",
			`http://${NEXUS_PLACEHOLDER}:8081/${toPathPlaceholder("repository/releases")}`,
		],
		["https://nexus.acme.example", `https://${NEXUS_PLACEHOLDER}`],
		["https://nexus.acme.example/simple/", `https://${NEXUS_PLACEHOLDER}/${toPathPlaceholder("simple")}/`],
		["https://github.com/acme/kit", `https://github.com/${toPathPlaceholder("acme/kit")}`],
		[
			"https://pkgs.dev.azure.com/acme/_packaging/feed/nuget/v3/index.json",
			`https://pkgs.dev.azure.com/${toPathPlaceholder("acme/_packaging/feed/nuget/v3/index.json")}`,
		],
		// each prefix that a package manager writes before a scheme
		[
			"sparse+https://crates.acme.example/index",
			`sparse+https://${toHostPlaceholder("crates.acme.example")}/${toPathPlaceholder("index")}`,
		],
		[
			"git+ssh://git@git.acme.example/acme/kit",
			`git+ssh://git@${toHostPlaceholder("git.acme.example")}/${toPathPlaceholder("acme/kit")}`,
		],
		[
			"scm:git:https://git.acme.example/kit",
			`scm:git:https://${toHostPlaceholder("git.acme.example")}/${toPathPlaceholder("kit")}`,
		],
		["file:///srv/packages/kit", `file:///${toPathPlaceholder("srv/packages/kit")}`],
		// ssh addresses with no scheme
		[
			"git@git.acme.example:acme/kit.git",
			`git@${toHostPlaceholder("git.acme.example")}:${toPathPlaceholder("acme/kit.git")}`,
		],
		["git@github.com:acme/kit.git", `git@github.com:${toPathPlaceholder("acme/kit.git")}`],
		["deploy@git.acme.example:kit", `[hidden]@${toHostPlaceholder("git.acme.example")}:${toPathPlaceholder("kit")}`],
		// an IP address, a name with no dot and capital letters
		["http://10.4.0.12:8080/x", `http://${toHostPlaceholder("10.4.0.12")}:8080/${toPathPlaceholder("x")}`],
		["http://[fd00::1]:8080/x", `http://${toHostPlaceholder("[fd00::1]")}:8080/${toPathPlaceholder("x")}`],
		["http://nexus:8081/x", `http://${toHostPlaceholder("nexus")}:8081/${toPathPlaceholder("x")}`],
		["https://NEXUS.Acme.Example/x", `https://${NEXUS_PLACEHOLDER}/${toPathPlaceholder("x")}`],
	])("%s keeps its shape with placeholders", (writtenAddress, modelAddress) => {
		// read it alone, in quotes and as an element's text
		expect(toPrivateText(writtenAddress)).toBe(modelAddress)
		expect(toPrivateText(`url = "${writtenAddress}"`)).toBe(`url = "${modelAddress}"`)
		expect(toPrivateText(`<url>${writtenAddress}</url>`)).toBe(`<url>${modelAddress}</url>`)
	})

	test("a Windows network folder keeps its shape, with plain and with escaped backslashes", () => {
		const [serverPlaceholder, pathPlaceholder] = [toHostPlaceholder("build01"), toPathPlaceholder("packages\\kit")]
		expect(toPrivateText('<add key="local" value="\\\\build01\\packages\\kit" />')).toBe(
			`<add key="local" value="\\\\${serverPlaceholder}\\${pathPlaceholder}" />`,
		)
		expect(toPrivateText('"local": "\\\\\\\\build01\\\\packages\\\\kit"')).toBe(
			`"local": "\\\\\\\\${serverPlaceholder}\\\\${pathPlaceholder}"`,
		)
	})

	test.each([
		// a properties file escapes each colon, and it can escape a slash too
		["https\\://nexus.acme.example\\:8081/x", `https\\://${NEXUS_PLACEHOLDER}:8081/${toPathPlaceholder("x")}`],
		["https\\:\\/\\/nexus.acme.example/x", `https\\:\\/\\/${NEXUS_PLACEHOLDER}/${toPathPlaceholder("x")}`],
		// TOML's and JSON's escapes, and XML character references
		["https\\u003a//nexus.acme.example/x", `https\\u003a//${NEXUS_PLACEHOLDER}/${toPathPlaceholder("x")}`],
		[
			"https:\\u002F\\U0000002fnexus.acme.example/x",
			`https:\\u002F\\U0000002f${NEXUS_PLACEHOLDER}/${toPathPlaceholder("x")}`,
		],
		[
			"https&#58;&#47;&#x2F;nexus.acme.example&#47;x",
			`https&#58;&#47;&#x2F;${NEXUS_PLACEHOLDER}/${toPathPlaceholder("x")}`,
		],
		[
			"git\\u0040git.acme.example\\u003akit.git",
			`git@${toHostPlaceholder("git.acme.example")}:${toPathPlaceholder("kit.git")}`,
		],
		// Yarn encodes the address of an archive
		["https%3A%2F%2Fnexus.acme.example%2Fx", `https%3A%2F%2F${NEXUS_PLACEHOLDER}%2F${toPathPlaceholder("x")}`],
	])("%s is found with its escaped characters", (writtenAddress, modelAddress) => {
		expect(toPrivateText(`source = "${writtenAddress}"`)).toBe(`source = "${modelAddress}"`)
	})

	test.each([
		"https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz",
		"https://registry.yarnpkg.com/left-pad/-/left-pad-1.3.0.tgz#5b8a3a7765dfe001261dde915589e782f8c94d1e",
		"https://pypi.org/simple/",
		"https://files.pythonhosted.org/packages/9d/be/requests-2.31.0.tar.gz",
		"registry+https://github.com/rust-lang/crates.io-index",
		"sparse+https://index.crates.io/",
		"https://static.crates.io/crates/serde/serde-1.0.219.crate",
		"https://repo.maven.apache.org/maven2/",
		"https\\://services.gradle.org/distributions/gradle-8.10-bin.zip",
		"https://api.nuget.org/v3/index.json",
		"http://schemas.microsoft.com/developer/msbuild/2003",
		"http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd",
		"http://localhost:4873/",
		"http://127.0.0.1:8080/x",
		`https://\${nexus.host}`,
		"$(NuGetFeed)",
	])("the public or local address %s stays", (writtenAddress) => {
		expect(toPrivateText(`url = "${writtenAddress}"`)).toBe(`url = "${writtenAddress}"`)
	})

	test("a host that only looks like a public one gets a placeholder", () => {
		// a longer name, another port, a public name as the user, an escaped dot, and other paths of listed hosts
		for (const privateAddress of [
			"https://crates.io.acme.example/index",
			"https://crates.io:8443/index",
			"https://crates.io@crates.acme.example/index",
			"https://crates.io\\u002Eacme.example/index",
			"https://repo.maven.apache.org/acme/",
			"https://github.com/rust-lang/crates.io-index-acme",
			"https://github.com/rust-lang/crates.io-index/../../acme/kit",
		]) {
			const modelText = toPrivateText(`index = "${privateAddress}"`)
			expect(modelText).not.toContain("acme")
			expect(modelText).toMatch(/private-server-[\da-f]{8}|github\.com\/path-[\da-f]{8}/)
		}
	})

	test("each address on a line gets its own placeholder, and the punctuation around it stays", () => {
		// a public address between two private ones, a link's text and target, and the brackets of an old lockfile
		const kitAddress = `https://${NEXUS_PLACEHOLDER}/${toPathPlaceholder("kit")}`
		expect(
			toPrivateText(
				'kit = { index = "https://nexus.acme.example/kit", homepage = "https://crates.io/crates/kit", git = "ssh://git@nexus.acme.example/kit" }',
			),
		).toBe(
			`kit = { index = "${kitAddress}", homepage = "https://crates.io/crates/kit", git = "ssh://git@${NEXUS_PLACEHOLDER}/${toPathPlaceholder("kit")}" }`,
		)
		expect(toPrivateText("# [https://crates.io/crates/serde](https://nexus.acme.example/kit), then stop.")).toBe(
			`# [https://crates.io/crates/serde](${kitAddress}), then stop.`,
		)
		expect(toPrivateText('"checksum kit 1.0.0 (registry+https://nexus.acme.example/kit)" = "0"')).toBe(
			`"checksum kit 1.0.0 (registry+${kitAddress})" = "0"`,
		)

		// the sources of a project, with a semicolon between them
		expect(toPrivateText("https://api.nuget.org/v3/index.json;https://nexus.acme.example/kit;../local")).toBe(
			`https://api.nuget.org/v3/index.json;${kitAddress};../local`,
		)
	})

	test("one server has one placeholder in every file, and no placeholder gets a placeholder of its own", () => {
		// three files name one host: with a path, with escaped slashes in a setting, and alone
		const { modelTexts, realNames } = toModelPackageTexts(
			[
				{ packageText: "<url>https://nexus.acme.example/releases</url>" },
				{ packageText: 'nexus.url = "https:&#47;&#47;nexus.acme.example"' },
				{ packageText: "label = nexus.acme.example, eu.nexus.acme.example, *.acme.example" },
			],
			PRIVATE_REPOSITORY,
		)
		expect(modelTexts).toEqual([
			`<url>https://${NEXUS_PLACEHOLDER}/${toPathPlaceholder("releases")}</url>`,
			`nexus.url = "https:&#47;&#47;${NEXUS_PLACEHOLDER}"`,
			`label = ${NEXUS_PLACEHOLDER}, ${toHostPlaceholder("eu.nexus.acme.example")}, *.${toHostPlaceholder("acme.example")}`,
		])

		// each placeholder keeps its real name, and no real name is a placeholder
		expect(realNames.get(NEXUS_PLACEHOLDER)).toBe("nexus.acme.example")
		expect(realNames.get(toPathPlaceholder("releases"))).toBe("releases")
		expect([...realNames.values()].join(" ")).not.toMatch(/private-server|path-/)
	})

	test("two repositories have different placeholders for one server", () => {
		const otherRepository = { ...PRIVATE_REPOSITORY, githubRepositoryId: 2 }
		const privateAddress = "https://nexus.acme.example/x"
		expect(toModelText(privateAddress, otherRepository)).not.toBe(toPrivateText(privateAddress))
		expect(toModelText(privateAddress, otherRepository)).toMatch(
			/^https:\/\/private-server-[\da-f]{8}\/path-[\da-f]{8}$/,
		)
	})
})

describe("what a dependency is pinned to", () => {
	const gitAddress = `https://${toHostPlaceholder("git.acme.example")}/${toPathPlaceholder("acme/kit.git")}`
	test.each([
		// a revision after the repository, as Swift and pip write it
		["@v1.2", "@v1.2"],
		["@release/2026.1", "@release/2026.1"],
		// a tag, a range, a branch and a commit in the fragment
		["#v1.2.0", "#v1.2.0"],
		["#semver:^1.2", "#semver:^1.2"],
		["#egg=kit&subdirectory=python", "#egg=kit&subdirectory=python"],
		["?branch=main#0123456789abcdef0123456789abcdef01234567", "?branch=main#0123456789abcdef0123456789abcdef01234567"],
		// every other parameter of a private address, and a fragment in a key's shape
		["?rev=abc1234&account=77", "?rev=abc1234&account=[hidden]"],
		[`?access_token=${FEED_KEY}#v1.2.0`, "?access_token=[hidden]#v1.2.0"],
		[`#${FEED_KEY}`, "#[hidden]"],
	])("%s stays readable without a credential", (dependencyPin, modelPin) => {
		expect(toPrivateText(`kit = "https://git.acme.example/acme/kit.git${dependencyPin}"`)).toBe(
			`kit = "${gitAddress}${modelPin}"`,
		)
	})

	test("a package's file and an image's version stay outside the path's placeholder", () => {
		const repositoryAddress = `https://${NEXUS_PLACEHOLDER}/${toPathPlaceholder("repository/npm")}`
		for (const fileName of [
			"kit-1.2.0.tgz",
			"gradle-8.5-bin.zip",
			"kit-1.2.0-py3-none-any.whl",
			"Acme.Kit.1.2.0.nupkg",
		]) {
			expect(toPrivateText(`"https://nexus.acme.example/repository/npm/${fileName}"`)).toBe(
				`"${repositoryAddress}/${fileName}"`,
			)
		}
		expect(toPrivateText("image = nexus.acme.example:5000/orders:1.4.2")).toBe(
			`image = ${NEXUS_PLACEHOLDER}:5000/${toPathPlaceholder("orders")}:1.4.2`,
		)
	})
})

describe("a credential", () => {
	test.each([
		[
			"https://ci:s3cret@nexus.acme.example/nuget?sig=9#a",
			`https://[hidden]@${NEXUS_PLACEHOLDER}/${toPathPlaceholder("nuget")}?sig=[hidden]#a`,
		],
		["https://ci@nexus.acme.example/nuget", `https://[hidden]@${NEXUS_PLACEHOLDER}/${toPathPlaceholder("nuget")}`],
		["https://user:token@api.nuget.org/v3/index.json", "https://[hidden]@api.nuget.org/v3/index.json"],
		["https://index.crates.io/?token=kettle", "https://index.crates.io/?token=[hidden]"],
		["https://index.crates.io/?%74oken=kettle", "https://index.crates.io/?%74oken=[hidden]"],
		// a reference to a variable is no secret
		[
			`https://ci:\${NEXUS_PASSWORD}@nexus.acme.example/x`,
			`https://[hidden]:\${NEXUS_PASSWORD}@${NEXUS_PLACEHOLDER}/${toPathPlaceholder("x")}`,
		],
		[
			`https://\${NEXUS_TOKEN}@nexus.acme.example/x`,
			`https://\${NEXUS_TOKEN}@${NEXUS_PLACEHOLDER}/${toPathPlaceholder("x")}`,
		],
	])("%s is hidden in a private repository", (writtenAddress, modelAddress) => {
		expect(toPrivateText(`url = "${writtenAddress}"`)).toBe(`url = "${modelAddress}"`)
	})

	test.each([
		["https://ci:s3cret@nexus.acme.example/nuget?sig=9#a", "https://[hidden]@nexus.acme.example/nuget?sig=[hidden]#a"],
		["https://github.com/acme/kit?access_token=kettle", "https://github.com/acme/kit?access_token=[hidden]"],
		[`https://feeds.acme.example/${FEED_KEY}/v3/index.json`, "https://feeds.acme.example/[hidden]/v3/index.json"],
	])("%s is hidden in a public repository, and the rest stays", (writtenAddress, modelAddress) => {
		expect(toPublicText(`url = "${writtenAddress}"`)).toBe(`url = "${modelAddress}"`)
	})

	test.each(["pass", "pat", "jwt", "_auth", "access", "session", "oauth_code"])(
		"a parameter with the name %s is hidden",
		(parameterName) => {
			const writtenAddress = `https://feeds.acme.example/simple?${parameterName}=kettle&format=json&author=ada`
			expect(toPublicText(`url = "${writtenAddress}"`)).toBe(`url = "${writtenAddress.replace("kettle", "[hidden]")}"`)
		},
	)

	test("a public repository's address with no credential stays as written", () => {
		// a private registry, a git tag and commit, a port and a query with no credential
		for (const publicAddress of [
			"https://packages.acme.example/maven",
			"git+https://github.com/acme/kit.git#v1.2.0",
			"git+https://github.com/acme/kit?branch=main#0123456789abcdef0123456789abcdef01234567",
			"https\\://nexus.acme.example\\:8081/x?format=zip",
			"git@git.acme.example:acme/kit.git",
			"\\\\build01\\packages",
			"systemProp.https.proxyHost=proxy.acme.example",
			"https://packages.acme.example/kit@10.20.30.40",
		]) {
			expect(toPublicText(`url = "${publicAddress}"`)).toBe(`url = "${publicAddress}"`)
		}
	})

	test("an unknown visibility counts as private", () => {
		const unknownRepository = { githubRepositoryId: 1, visibility: "internal" } as unknown as PackageRepository
		expect(toModelText("https://nexus.acme.example", unknownRepository)).toBe(`https://${NEXUS_PLACEHOLDER}`)
	})

	test("a key in a feed's path is neither shown nor stored", () => {
		const { modelTexts, realNames } = toModelPackageTexts(
			[{ packageText: `https://feeds.acme.example/F/kit/auth/${FEED_KEY}/api/v3/index.json` }],
			PRIVATE_REPOSITORY,
		)
		expect(modelTexts.join()).not.toContain(FEED_KEY)
		expect([...realNames.values()]).toContain("F/kit/auth/[hidden]/api/v3/index.json")
	})

	test("a quoted password with any character shows neither itself nor its host", () => {
		// an apostrophe, the other quote, a space, angle brackets, an escaped quote, a slash, and one quote inside three
		const quotedPasswords = [
			['"', "ket'tle"],
			["'", 'ket"tle'],
			['"', "ket tle"],
			['"', "<kettle>"],
			['"', 'ket\\"tle'],
			['"', "ket/tle"],
			['"', "ket#tle"],
			['"""', `"ket'tle`],
			["'''", `'ket"tle`],
		]
		for (const [quoteMark, quotedPassword] of quotedPasswords) {
			for (const toModelLine of [toPrivateText, toPublicText]) {
				const modelLine = toModelLine(
					`index = ${quoteMark}https://bot:${quotedPassword}@crates.acme.example/index${quoteMark} # end`,
				)
				expect(modelLine).toMatch(/^index = ["']{1,3}(?:https:\/\/\[hidden\]@|\[redacted URL\])/)
				expect(modelLine).toEndWith(`${quoteMark} # end`)
				expect(modelLine).not.toMatch(/ket|tle|bot:/)
			}
			expect(
				toPrivateText(`index = ${quoteMark}https://bot:${quotedPassword}@crates.acme.example/index${quoteMark}`),
			).not.toContain("acme")
		}
	})

	test("a password with a space and no quotes is masked up to its host, and an email address stays", () => {
		for (const addressScheme of ["https", "git+ssh"]) {
			expect(toPrivateText(`${addressScheme}://user:p ss3cret@nexus.acme.example/kit # end`)).toBe(
				`${ADDRESS_MASK} # end`,
			)
		}
		expect(toPrivateText("https://nexus.acme.example/kit ada@acme.example")).toBe(
			`https://${NEXUS_PLACEHOLDER}/${toPathPlaceholder("kit")} ada@acme.example`,
		)
	})

	test("an at sign after the host masks the address unless a package's name or a version explains it", () => {
		// the slash or the port can be a part of the password
		for (const writtenAddress of [
			"https://ci:s3/cret@nexus.acme.example/x",
			"https://ci.team:12/34@nexus.acme.example/x",
		]) {
			expect(toPrivateText(`url = "${writtenAddress}"`)).toBe(`url = "${ADDRESS_MASK}"`)
			expect(toPublicText(`url = "${writtenAddress}"`)).toBe(`url = "${ADDRESS_MASK}"`)
		}
		// an npm scope, a version of an image and a git revision
		expect(toPublicText("https://ci:s3cret@npm.acme.example/@acme/kit/-/kit-1.0.0.tgz")).toBe(
			"https://[hidden]@npm.acme.example/@acme/kit/-/kit-1.0.0.tgz",
		)
		expect(toPublicText("https://ci:s3cret@npm.acme.example/kit@1.0.0")).toBe(
			"https://[hidden]@npm.acme.example/kit@1.0.0",
		)
		expect(toPublicText("git+https://ci:s3cret@git.acme.example/kit.git@main")).toBe(
			"git+https://[hidden]@git.acme.example/kit.git@main",
		)
	})
})

describe("the lines of a file", () => {
	test("an address over several lines is masked on each of them, with either line ending", () => {
		// a continued value in three quotes, then one with blank lines after the backslash
		const configLines = [
			'index = "sparse+https://nexus.acme.example/x"',
			"",
			'mirror = """https://crates.acme\\',
			"",
			" \t",
			'  .example/mirror"""',
			'protocol = "sparse"',
		]
		const modelLines = [
			`index = "sparse+https://${NEXUS_PLACEHOLDER}/${toPathPlaceholder("x")}"`,
			"",
			ADDRESS_MASK,
			"",
			ADDRESS_MASK,
			ADDRESS_MASK,
			'protocol = "sparse"',
		]
		for (const lineEnding of ["\n", "\r\n"]) {
			expect(toPrivateText(configLines.join(lineEnding)).split(lineEnding)).toEqual(modelLines)
		}

		// a public repository's credential can cross a line break too
		expect(toPublicText("releases=https\\://deploy\\:\\\n  s3cret@nexus.acme.example/x\ncaching=true")).toBe(
			`${ADDRESS_MASK}\n${ADDRESS_MASK}\ncaching=true`,
		)
	})

	test("a continued run of lines stays if a model may read each address in it", () => {
		const continuedText = 'dl = """https://crates.io/api\\\n  /v1/crates"""\nprotocol = "sparse"'
		expect(toPrivateText(continuedText)).toBe(continuedText)
		const privateText = 'index = """https://nexus.acme.example\\\n  /x"""'
		expect(toPublicText(privateText)).toBe(privateText)
	})

	test("a text with no address stays", () => {
		// an author's email address, package names, versions, a namespace, a file's name and a comment's sentence
		const packageText = [
			'authors = ["Ada Lovelace <ada@acme.example>"]',
			'kit = { version = "2", registry = "acme" }',
			"group = com.acme.billing",
			"<RootNamespace>Acme.Billing</RootNamespace>",
			'<PackageReference Include="Acme.Billing" Version="1.2.3" />',
			"catalog = libs.versions.toml",
			"kit@npm:^1.0, @acme/kit@1.2.3:",
			"  version: 1.2.3(debug@4.3.4)",
			"# note: https is required. see Acme.Billing.Host: the sign-in packages",
			"// a comment",
			"file:../kit",
		].join("\n")
		expect(toPrivateText(packageText)).toBe(packageText)
		expect(toPublicText(packageText)).toBe(packageText)
	})

	describe("a hostile text of the largest admitted size is read in linear time", () => {
		// 200 KB of each crafted run, which a nested search would read in quadratic time
		const longRuns = [
			"a".repeat(200_000),
			"a@".repeat(100_000),
			"a.".repeat(100_000),
			"https://a:b".repeat(18_000),
			"https://a:b ".repeat(16_000),
			`https://${")".repeat(200_000)}`,
			`https://a:${"b ".repeat(100_000)}`,
			`"${"https://a:b/@".repeat(15_000)}`,
			"\\\n".repeat(100_000),
			"https://a.b/c\\\n".repeat(13_000),
			"$a".repeat(100_000),
			"a.b.example/".repeat(16_000),
			",git@a&#58;".repeat(18_000),
			`//${"a.".repeat(100_000)}`,
			`https://${"a:".repeat(100_000)}/`,
			`https://a:b@c/@1.${"1".repeat(200_000)}@`,
			" //a.b/".repeat(25_000),
			`source = ${'\\"'.repeat(100_000)}`,
		]

		// try a slow read again, because a nested search is slow each time and a busy machine is not
		test.each(longRuns)(
			"text %#",
			(longRun) => {
				// time it for a private and for a public repository
				for (const packageRepository of [PRIVATE_REPOSITORY, PUBLIC_REPOSITORY]) {
					const startedAt = performance.now()
					toModelText(longRun, packageRepository)
					expect(performance.now() - startedAt, longRun.slice(0, 40)).toBeLessThan(1000)
				}
			},
			{ retry: 2 },
		)
	})
})

// return one package text as a model reads it for a private repository
function toPrivateText(packageText: string): string {
	return toModelText(packageText, PRIVATE_REPOSITORY)
}

// return one package text as a model reads it for a public repository
function toPublicText(packageText: string): string {
	return toModelText(packageText, PUBLIC_REPOSITORY)
}

function toModelText(packageText: string, packageRepository: PackageRepository): string {
	return toModelPackageTexts([{ packageText }], packageRepository).modelTexts.join()
}
