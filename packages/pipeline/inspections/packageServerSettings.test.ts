// the tests of servers that a package file names with no scheme: settings, build scripts and hosts that a file repeats
import { describe, expect, test } from "bun:test"
import { NEXUS_PLACEHOLDER, toHostPlaceholder, toPathPlaceholder } from "./packageRepositoryTestFixtures"
import { ADDRESS_MASK } from "./packageServerAddress"
import { replaceKnownHosts, replaceServerSettings } from "./packageServerSettings"
import { createServerPlaceholders, type ServerPlaceholders } from "./serverPlaceholders"

// the placeholder of a proxy that several settings name
const PROXY_PLACEHOLDER = toHostPlaceholder("proxy.acme.example")

describe("a setting that names a server", () => {
	test.each([
		// the settings of Gradle and Maven
		["systemProp.https.proxyHost=proxy.acme.example", `systemProp.https.proxyHost=${PROXY_PLACEHOLDER}`],
		["proxyHost=mirror.acme.sh", `proxyHost=${toHostPlaceholder("mirror.acme.sh")}`],
		[
			"systemProp.http.nonProxyHosts=*.acme.example|localhost|10.*",
			`systemProp.http.nonProxyHosts=*.${toHostPlaceholder("acme.example")}|localhost|10.*`,
		],
		[
			"org.gradle.jvmargs=-Xmx2g -Dhttps.proxyHost=proxy.acme.example -Dfile.encoding=UTF-8",
			`org.gradle.jvmargs=-Xmx2g -Dhttps.proxyHost=${PROXY_PLACEHOLDER} -Dfile.encoding=UTF-8`,
		],
		["<nexus.host>nexus.acme.example</nexus.host>", `<nexus.host>${NEXUS_PLACEHOLDER}</nexus.host>`],
		[
			"<proxy><host>proxy</host><port>8080</port></proxy>",
			`<proxy><host>${toHostPlaceholder("proxy")}</host><port>8080</port></proxy>`,
		],
		["internalNexus=nexus.acme.example", `internalNexus=${NEXUS_PLACEHOLDER}`],
		["artifactory = nexus.acme.example", `artifactory = ${NEXUS_PLACEHOLDER}`],
		["allowedDomains=acme.example", `allowedDomains=${toHostPlaceholder("acme.example")}`],
		// the settings of NuGet and MSBuild
		[
			'<add key="http_proxy" value="PROXY.ACME.LOCAL:8080" />',
			`<add key="http_proxy" value="${toHostPlaceholder("PROXY.ACME.LOCAL")}:8080" />`,
		],
		[
			"<NuGetServer>NUGET.ACME.LOCAL:8443</NuGetServer>",
			`<NuGetServer>${toHostPlaceholder("NUGET.ACME.LOCAL")}:8443</NuGetServer>`,
		],
		[
			"<ContainerRegistry>registry.acme.example</ContainerRegistry>",
			`<ContainerRegistry>${toHostPlaceholder("registry.acme.example")}</ContainerRegistry>`,
		],
		[
			"<ContainerBaseImage>registry.acme.example/base/aspnet:10.0</ContainerBaseImage>",
			`<ContainerBaseImage>${toHostPlaceholder("registry.acme.example")}/${toPathPlaceholder("base/aspnet")}:10.0</ContainerBaseImage>`,
		],
		// the settings of pip, uv and Yarn, on one line and on lines of their own
		["--trusted-host pypi.acme.example", `--trusted-host ${toHostPlaceholder("pypi.acme.example")}`],
		[
			"trusted-host =\n    pypi.acme.example\n    other.acme.example:8080\n[install]",
			`trusted-host =\n    ${toHostPlaceholder("pypi.acme.example")}\n    ${toHostPlaceholder("other.acme.example")}:8080\n[install]`,
		],
		[
			'allow-insecure-host = ["pypi.acme.example:8080", "localhost"]',
			`allow-insecure-host = ["${toHostPlaceholder("pypi.acme.example")}:8080", "localhost"]`,
		],
		[
			'unsafeHttpWhitelist:\n  - "*.acme.example"\n  - nexus.acme.example\nother: x',
			`unsafeHttpWhitelist:\n  - "*.${toHostPlaceholder("acme.example")}"\n  - ${NEXUS_PLACEHOLDER}\nother: x`,
		],
		// an address of a private network
		["proxy_host = 10.4.0.12", `proxy_host = ${toHostPlaceholder("10.4.0.12")}`],
	])("%s gets a placeholder", (packageText, modelText) => {
		expect(replaceServerSettings({ packageText }, createServerPlaceholders(1))).toBe(modelText)

		// a public repository keeps it as written
		expect(replaceServerSettings({ packageText })).toBe(packageText)
	})

	test.each([
		// a group, a namespace, a version, a file, a folder and a class
		"group=com.acme.billing",
		"repositoryPackage=com.acme.billing",
		"<RootNamespace>Acme.Billing</RootNamespace>",
		"<AssemblyName>Acme.Billing.Host</AssemblyName>",
		"<source>1.8</source>",
		"repositoryVersion=1.2.3",
		"catalogSource=libs.versions.toml",
		"source = ../packages",
		"mainServer=Acme.Orders.Api",
		'[tool.coverage.run]\nsource = ["orders.api"]',
		// packages that have such a name, in a manifest and in each lockfile
		'"http-proxy": "npm:http-proxy@latest"',
		'"http-proxy": "^1.18.1"',
		'"virtual-host": "next"',
		"  http-proxy: 1.18.1(debug@4.3.4)",
		"acme-host:1.2.3=compileClasspath,runtimeClasspath",
		'"http-proxy": ["http-proxy@1.18.1", "", { "dependencies": { "eventemitter3": "^4.0.0" } }, "sha512-x"],',
		'"repository": "acme/kit"',
		"io.ktor:ktor-client-proxy:2.3.1",
		// a command's option, an email address, a word that ends like a setting, and a sentence
		'"dev": "vite --host lan", "start": "next dev --hostname app"',
		'"dev": "vite --host=lan"',
		"serverAddress = ada@acme",
		"ghost=nexus.acme",
		"# Named by Acme.Dashboard.Host: the sign-in packages above bring it",
		// an image of a public registry and the machine itself
		"image: eclipse-temurin:21-jre",
		"<ContainerBaseImage>mcr.microsoft.com/dotnet/aspnet:10.0</ContainerBaseImage>",
		"proxyHost=localhost",
		"proxyHost=true",
	])("%s stays", (packageText) => {
		expect(replaceServerSettings({ packageText }, createServerPlaceholders(1))).toBe(packageText)
	})

	test.each(["rs", "vue", "svelte"])("a .%s server with a port hides its credential and host", (suffix) => {
		// Distinguish an explicit server from a local source path.
		const host = `packages.acme.${suffix}`
		const packageText = `registry=reader:token@${host}:8080/nuget`
		expect(replaceServerSettings({ packageText }, createServerPlaceholders(1))).toBe(
			`registry=[hidden]@${toHostPlaceholder(host)}:8080/${toPathPlaceholder("nuget")}`,
		)
		expect(replaceServerSettings({ packageText })).toBe(`registry=[hidden]@${host}:8080/nuget`)
		// Hide the same private host with no credential.
		expect(replaceServerSettings({ packageText: `registry=${host}:8080` }, createServerPlaceholders(1))).toBe(
			`registry=${toHostPlaceholder(host)}:8080`,
		)
	})

	test("a proxy's credential is hidden for a private and for a public repository", () => {
		// a password with an at sign, and a server with no dot in its name
		expect(
			replaceServerSettings(
				{ packageText: 'proxy = "ci:s3@cret@proxy.acme.example:8080"' },
				createServerPlaceholders(1),
			),
		).toBe(`proxy = "[hidden]@${PROXY_PLACEHOLDER}:8080"`)
		expect(replaceServerSettings({ packageText: 'proxy = "ci:s3@cret@proxy.acme.example:8080"' })).toBe(
			'proxy = "[hidden]@proxy.acme.example:8080"',
		)
		expect(replaceServerSettings({ packageText: "--proxy ci:s3cret@proxy01:8080" })).toBe(
			"--proxy [hidden]@proxy01:8080",
		)

		// mask the whole value if no host follows the credential, and keep the lines of a list
		expect(replaceServerSettings({ packageText: 'proxy = "ci:s3cret@%%"' })).toBe(`proxy = "${ADDRESS_MASK}"`)
		expect(replaceServerSettings({ packageText: '"proxies": [\n  "ci:s3cret@proxy01:8080",\n  "proxy02"\n]' })).toBe(
			`"proxies": ${Array(4).fill(ADDRESS_MASK).join("\n")}`,
		)
	})
})

describe("a build script", () => {
	test.each([
		// a string that the script assigns, with and without a type
		['def nexusHost = "nexus.acme.example"', `def nexusHost = "${NEXUS_PLACEHOLDER}"`],
		[
			'val nexusHost: String = "NEXUS.ACME.LOCAL"',
			`val nexusHost: String = "${toHostPlaceholder("NEXUS.ACME.LOCAL")}"`,
		],
		["ext.proxyHost = 'proxy'", `ext.proxyHost = '${toHostPlaceholder("proxy")}'`],
		[
			'ext { proxyHost = "proxy"; nexusHost = "nexus" }',
			`ext { proxyHost = "${toHostPlaceholder("proxy")}"; nexusHost = "${toHostPlaceholder("nexus")}" }`,
		],
		// a string in a call of the same statement, also on its next line
		[
			'systemProperty("https.proxyHost", "proxy.acme.example")',
			`systemProperty("https.proxyHost", "${PROXY_PLACEHOLDER}")`,
		],
		[
			'val nexusHost = System.getenv("NEXUS_HOST")\n\t?: "nexus.acme.example"',
			`val nexusHost = System.getenv("NEXUS_HOST")\n\t?: "${NEXUS_PLACEHOLDER}"`,
		],
		// a string after an empty one, and after one with an escape
		['registry("", "nexus.acme.example:8443")', `registry("", "${NEXUS_PLACEHOLDER}:8443")`],
		['registry("C:\\\\kit", "nexus.acme.example:8443")', `registry("C:\\\\kit", "${NEXUS_PLACEHOLDER}:8443")`],
		// a string that holds a semicolon and another setting's name, and one after the string that names the setting
		['mirrorUrl = "nexus.acme.example/a;url=b"', `mirrorUrl = "${NEXUS_PLACEHOLDER}/${toPathPlaceholder("a;url=b")}"`],
		['args("--registry=main", "nexus.acme.example:8443")', `args("--registry=main", "${NEXUS_PLACEHOLDER}:8443")`],
		// a string after a comment with an apostrophe
		["/* don't */ mirrorUrl = 'nexus.acme.example:8443'", `/* don't */ mirrorUrl = '${NEXUS_PLACEHOLDER}:8443'`],
		// a host with no dot in its name after another setting's name
		[
			'proxy(host: "squid", fallbackHost: "cache")',
			`proxy(host: "${toHostPlaceholder("squid")}", fallbackHost: "${toHostPlaceholder("cache")}")`,
		],
		['/* host */ proxyHost = "squid"', `/* host */ proxyHost = "${toHostPlaceholder("squid")}"`],
	])("%s gets a placeholder", (packageText, modelText) => {
		expect(replaceServerSettings({ packageText, isBuildScript: true }, createServerPlaceholders(1))).toBe(modelText)
		expect(replaceServerSettings({ packageText, isBuildScript: true })).toBe(packageText)
	})

	test("a credential after a semicolon is hidden for a private and for a public repository", () => {
		const packageText = 'url = "a;uri=deploy:kettle99@nexus.acme.example:8443"'
		expect(replaceServerSettings({ packageText, isBuildScript: true }, createServerPlaceholders(1))).toBe(
			`url = "[hidden]@${NEXUS_PLACEHOLDER}:8443"`,
		)
		expect(replaceServerSettings({ packageText, isBuildScript: true })).toBe('url = "[hidden]@nexus.acme.example:8443"')
	})

	test.each([
		["letters", "a"],
		["semicolons", ";"],
		["escaped quotes", '\\"'],
		["settings", ";url="],
	])("a line that ends with 200 KB of %s hides its server", (_, repeatedText) => {
		const lineEnd = ` // ${repeatedText.repeat(200_000 / repeatedText.length)}`
		const packageText = `mirrorUrl = "nexus.acme.example:8443"${lineEnd}`
		const startedAt = performance.now()
		expect(replaceServerSettings({ packageText, isBuildScript: true }, createServerPlaceholders(1))).toBe(
			`mirrorUrl = "${NEXUS_PLACEHOLDER}:8443"${lineEnd}`,
		)
		expect(performance.now() - startedAt).toBeLessThan(500)
	})

	test.each([
		'val nexusHost = project.property("acme.nexus") as String',
		"source = sourceSets.main.java",
		'implementation("io.ktor:ktor-client-host-common:2.3.1")',
		'applicationName = "Acme.Host"',
	])("%s stays", (packageText) => {
		expect(replaceServerSettings({ packageText, isBuildScript: true }, createServerPlaceholders(1))).toBe(packageText)
	})
})

test("a host that an address names gets its placeholder wherever a file repeats it", () => {
	const createNexusPlaceholders = (): ServerPlaceholders => {
		const serverPlaceholders = createServerPlaceholders(1)
		serverPlaceholders.toServerPlaceholder("private-server", "nexus.acme.example")
		return serverPlaceholders
	}

	// the same host in small and capital letters, one below it, a wildcard for its domain, and one with a port and a path
	expect(
		replaceKnownHosts(
			"a nexus.acme.example b NEXUS.ACME.EXAMPLE c eu.nexus.acme.example d *.acme.example e nexus.acme.example:80/x/y.",
			createNexusPlaceholders(),
		),
	).toBe(
		`a ${NEXUS_PLACEHOLDER} b ${NEXUS_PLACEHOLDER} c ${toHostPlaceholder("eu.nexus.acme.example")} d *.${toHostPlaceholder("acme.example")} e ${NEXUS_PLACEHOLDER}:80/${toPathPlaceholder("x/y")}.`,
	)

	// another host, the domain alone, a longer name and a namespace with capital letters stay
	const textWithOtherHosts =
		"docs.acme.example acme.example nexus.acme.example.org Nexus.Acme.Example my-nexus.acme.example"
	expect(replaceKnownHosts(textWithOtherHosts, createNexusPlaceholders())).toBe(textWithOtherHosts)
})

describe("a hostile text of the largest admitted size is read in linear time", () => {
	// 200 KB of each crafted run, which a nested search would read in quadratic time
	const longRuns = [
		"host".repeat(50_000),
		"host.".repeat(40_000),
		"proxyHost=".repeat(20_000),
		`proxyHost=${"a,".repeat(100_000)}`,
		`proxyHost=${" ".repeat(200_000)}`,
		`trusted-host =${"\n a".repeat(66_000)}`,
		`allow-insecure-host = [${'"a.b",'.repeat(33_000)}`,
		"<host>".repeat(33_000),
		`<add key="http_proxy" ${"x ".repeat(100_000)}`,
		"<name>host</name><value>".repeat(8_000),
		"--trusted-host ".repeat(13_000),
		`val host = ${'"a" '.repeat(50_000)}`,
		"a-b.c-d.".repeat(25_000),
	]

	// try a slow read again, because a nested search is slow each time and a busy machine is not
	test.each(longRuns)(
		"text %#",
		(packageText) => {
			// time it as a settings file and as a build script
			for (const isBuildScript of [false, true]) {
				const serverPlaceholders = createServerPlaceholders(1)
				const startedAt = performance.now()
				replaceKnownHosts(replaceServerSettings({ packageText, isBuildScript }, serverPlaceholders), serverPlaceholders)
				expect(performance.now() - startedAt, packageText.slice(0, 40)).toBeLessThan(1000)
			}
		},
		{ retry: 2 },
	)
})
