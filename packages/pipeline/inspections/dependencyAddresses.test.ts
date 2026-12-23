// the address mask's tests: each scheme and source prefix, credentials, hosts with a path prefix, and kept lines
import { describe, expect, test } from "bun:test"
import { ADDRESS_MASK, CARGO_PUBLIC_HOSTS, MAVEN_PUBLIC_HOSTS, maskDependencyAddresses } from "./dependencyAddresses"

describe("maskDependencyAddresses", () => {
	test("masks a url of each scheme on a private host", () => {
		// a private host stays hidden whether or not github.com addresses stay
		for (const urlScheme of ["https://", "http://", "ssh://", "git://", "file://"]) {
			const registryLine = `index = "${urlScheme}crates.acme.example/index"`
			expect(maskPrivateRepositoryText(registryLine)).toBe(`index = "${ADDRESS_MASK}"`)
			expect(maskPublicRepositoryText(registryLine)).toBe(`index = "${ADDRESS_MASK}"`)
		}
		expect(maskPrivateRepositoryText('path = "file:///srv/crates/parcel-kit"')).toBe(`path = "${ADDRESS_MASK}"`)
	})

	test("masks each Cargo source prefix on a private host and keeps it on a crates.io host", () => {
		// the prefixes that Cargo writes before a scheme
		for (const sourcePrefix of ["registry+", "sparse+", "git+"]) {
			const privateLine = `source = "${sourcePrefix}https://crates.acme.example/index"`
			const publicLine = `source = "${sourcePrefix}https://index.crates.io/"`
			expect(maskPrivateRepositoryText(privateLine)).toBe(`source = "${ADDRESS_MASK}"`)
			expect(maskPrivateRepositoryText(publicLine)).toBe(publicLine)
		}
		// mask an ssh address after a prefix on a host whose https addresses stay
		const sshLine = 'source = "git+ssh://github.com/rust-lang/crates.io-index"'
		expect(maskPublicRepositoryText(sshLine)).toBe(`source = "${ADDRESS_MASK}"`)
	})

	test("keeps every crates.io host with no credential", () => {
		const registryLines = [
			'dl = "https://crates.io/api/v1/crates"',
			'index = "sparse+https://index.crates.io/"',
			'dl = "https://static.crates.io/crates/serde/serde-1.0.219.crate"',
			'source = "registry+https://github.com/rust-lang/crates.io-index"',
		]
		// keep each address for a private repository too
		for (const registryLine of registryLines) {
			expect(maskPrivateRepositoryText(registryLine)).toBe(registryLine)
			expect(maskPublicRepositoryText(registryLine)).toBe(registryLine)
		}
	})

	test("masks an ssh style address for a public and a private repository", () => {
		// an ssh style address with a user, a host and a path, and an ssh url
		for (const sshAddress of ["git@github.com:acme/parcel-kit.git", "ssh://git@github.com/acme/parcel-kit"]) {
			const dependencyLine = `parcel-kit = { git = "${sshAddress}" }`
			expect(maskPrivateRepositoryText(dependencyLine)).toBe(`parcel-kit = { git = "${ADDRESS_MASK}" }`)
			expect(maskPublicRepositoryText(dependencyLine)).toBe(`parcel-kit = { git = "${ADDRESS_MASK}" }`)
		}
	})

	test("masks a credential on a public host", () => {
		// a user name, a token in the query and a token in the fragment, each on a host that stays without one
		const credentialAddresses = [
			"https://parcel-bot:hidden@crates.io/api/v1/crates",
			"sparse+https://index.crates.io/?token=hidden",
			"registry+https://github.com/rust-lang/crates.io-index#hidden",
			"https://hidden@github.com/acme/parcel-kit",
			"https://github.com/acme/parcel-kit?access_token=hidden",
		]
		for (const credentialAddress of credentialAddresses) {
			expect(maskPublicRepositoryText(`index = "${credentialAddress}"`)).toBe(`index = "${ADDRESS_MASK}"`)
		}
	})

	test("masks a quoted address up to its closing quote, whatever the password holds", () => {
		// an apostrophe, the other quote, a space, angle brackets, an escaped quote, and one quote inside three
		const quotedPasswords = [
			['"', "hid'den"],
			["'", 'hid"den'],
			['"', "hid den"],
			['"', "<hidden>"],
			['"', 'hid\\"den'],
			['"""', `"hid'den`],
			["'''", `'hid"den`],
		]
		for (const [quoteMark, password] of quotedPasswords) {
			const registryLine = `index = ${quoteMark}https://parcel-bot:${password}@crates.acme.example/index${quoteMark}`
			expect(maskPublicRepositoryText(registryLine)).toBe(`index = ${quoteMark}${ADDRESS_MASK}${quoteMark}`)
		}
	})

	test("masks an address with an apostrophe where no quote opens the address", () => {
		// an old lockfile's key, a comment and a line of a longer text
		const privateAddress = "registry+https://parcel-bot:hid'den@crates.acme.example/index"
		const checksumLine = `"checksum parcel-kit 1.0.0 (${privateAddress})" = "0"`
		expect(maskPublicRepositoryText(checksumLine)).toBe(`"checksum parcel-kit 1.0.0 (${ADDRESS_MASK})" = "0"`)
		expect(maskPublicRepositoryText(`# ${privateAddress} needs a login`)).toBe(`# ${ADDRESS_MASK} needs a login`)
		expect(maskPublicRepositoryText(`readme = '''\n${privateAddress}\n'''`)).toBe(`readme = '''\n${ADDRESS_MASK}\n'''`)
	})

	test("masks a public address that a private one follows with no gap or in the same quotes", () => {
		// a link's text and address in a comment, and two addresses in one value
		for (const sharedLine of [
			"# [https://crates.io/crates/serde](https://crates.acme.example/serde)",
			'description = "https://crates.io/crates/serde https://crates.acme.example/serde"',
		]) {
			expect(maskPublicRepositoryText(sharedLine)).not.toContain("acme.example")
		}
	})

	test("keeps a public host with a path prefix and masks the same host on another path", () => {
		// keep the index repository without the github.com rule
		const indexLine = 'source = "registry+https://github.com/rust-lang/crates.io-index"'
		expect(maskPrivateRepositoryText(indexLine)).toBe(indexLine)

		// mask another repository, a longer repository name and a path that climbs out of the prefix
		const otherGitHubPaths = [
			"acme/private-index",
			"rust-lang/crates.io-index-fork",
			"rust-lang/crates.io-index/../../acme/private-index",
		]
		for (const otherGitHubPath of otherGitHubPaths) {
			const maskedLine = maskPrivateRepositoryText(`index = "https://github.com/${otherGitHubPath}"`)
			expect(maskedLine).toBe(`index = "${ADDRESS_MASK}"`)
		}
	})

	test("masks a host that only looks like a public host", () => {
		// a longer host name, another port, a host written as a user name, and an escaped dot
		const privateAddresses = [
			"https://crates.io.acme.example/index",
			"https://crates.io:8443/index",
			"https://crates.io@crates.acme.example/index",
			"https://crates.io\\u002Eacme.example/index",
		]
		for (const privateAddress of privateAddresses) {
			expect(maskPublicRepositoryText(`index = "${privateAddress}"`)).toBe(`index = "${ADDRESS_MASK}"`)
		}
	})

	test("masks an address that writes a separator as a TOML escape", () => {
		// the short and the long escape of a colon, a slash and an at sign
		const escapedAddresses = [
			"https\\u003a//crates.acme.example/index",
			"https:\\u002F\\U0000002fcrates.acme.example/index",
			"sparse+https\\U0000003A//crates.acme.example/index",
			"git\\u0040git.acme.example:parcel-kit.git",
			"git@git.acme.example\\u003aparcel-kit.git",
		]
		for (const escapedAddress of escapedAddresses) {
			expect(maskPublicRepositoryText(`index = "${escapedAddress}"`)).toBe(`index = "${ADDRESS_MASK}"`)
		}
	})

	test("keeps a github.com repository address only if GitHub addresses stay", () => {
		// a repository address with no credential, as a manifest and as a lockfile write it
		for (const dependencyLine of [
			'parcel-kit = { git = "https://github.com/acme/parcel-kit" }',
			'source = "git+https://github.com/acme/parcel-kit.git"',
		]) {
			expect(maskPublicRepositoryText(dependencyLine)).toBe(dependencyLine)
			expect(maskPrivateRepositoryText(dependencyLine)).not.toContain("github.com")
		}
		// mask an address that names no repository, and a commit that a token could look like
		expect(maskPublicRepositoryText('git = "https://github.com/acme"')).toBe(`git = "${ADDRESS_MASK}"`)
		expect(maskPublicRepositoryText('source = "git+https://github.com/acme/parcel-kit?branch=main#0a1b2c3"')).toBe(
			`source = "${ADDRESS_MASK}"`,
		)
	})

	test("masks several addresses on one line and keeps the public one between them", () => {
		const dependencyLine =
			'parcel-kit = { registry-index = "https://crates.acme.example/index", homepage = "https://crates.io/crates/parcel-kit", git = "ssh://git@git.acme.example/parcel-kit" }'
		expect(maskPrivateRepositoryText(dependencyLine)).toBe(
			`parcel-kit = { registry-index = "${ADDRESS_MASK}", homepage = "https://crates.io/crates/parcel-kit", git = "${ADDRESS_MASK}" }`,
		)
	})

	test("keeps the punctuation that closes an address", () => {
		// an old lockfile writes each source in brackets, and a comment ends a sentence after an address
		const checksumLine = '"checksum parcel-kit 1.0.0 (registry+https://crates.acme.example/index)" = "0"'
		const commentLine = "# see https://crates.acme.example/docs, then https://crates.io/crates/serde."
		expect(maskPrivateRepositoryText(checksumLine)).toBe(`"checksum parcel-kit 1.0.0 (${ADDRESS_MASK})" = "0"`)
		expect(maskPrivateRepositoryText(commentLine)).toBe(`# see ${ADDRESS_MASK}, then https://crates.io/crates/serde.`)
	})

	test("keeps the line count of a multi-line text with either line ending", () => {
		// a private registry, the crates.io index and a private address that a continued line splits
		const configLines = [
			"[registries.acme]",
			'index = "sparse+https://crates.acme.example/index/"',
			"",
			"[source.crates-io]",
			'registry = "sparse+https://index.crates.io/"',
			'mirror = """https://crates.acme\\',
			'  .example/mirror"""',
			'protocol = "sparse"',
		]
		const maskedLines = [
			"[registries.acme]",
			`index = "${ADDRESS_MASK}"`,
			"",
			"[source.crates-io]",
			'registry = "sparse+https://index.crates.io/"',
			ADDRESS_MASK,
			ADDRESS_MASK,
			'protocol = "sparse"',
		]
		// mask every line of the continued run and leave each other line on its own line
		for (const lineEnding of ["\n", "\r\n"]) {
			const maskedText = maskPrivateRepositoryText(configLines.join(lineEnding))
			expect(maskedText.split(lineEnding)).toEqual(maskedLines)
		}
	})

	test("masks an address that a backslash and blank lines split", () => {
		// TOML drops every space and line break between the backslash and the next character
		const splitText = 'index = """https://crates.acme\\\n\n \t\n  .example/index"""\nprotocol = "sparse"'
		expect(maskPrivateRepositoryText(splitText)).toBe(
			`${ADDRESS_MASK}\n\n${ADDRESS_MASK}\n${ADDRESS_MASK}\nprotocol = "sparse"`,
		)
	})

	test("keeps a continued run of lines that holds only a public address", () => {
		const continuedText = 'dl = """https://crates.io/api\\\n  /v1/crates"""\nprotocol = "sparse"'
		expect(maskPrivateRepositoryText(continuedText)).toBe(continuedText)
	})

	test("returns a text with no address unchanged", () => {
		// an author's email address and a package's own features are no address
		const manifestText = [
			"[package]",
			'name = "parcel"',
			'version = "1.0.0"',
			'authors = ["Ada Lovelace <ada@acme.example>"]',
			"",
			"[dependencies]",
			'serde = { version = "1", features = ["derive"] }',
			'parcel-kit = { version = "2", registry = "acme" }',
		].join("\n")
		expect(maskPrivateRepositoryText(manifestText)).toBe(manifestText)
	})

	test("keeps Maven's and Gradle's public hosts and masks every other address", () => {
		// two hosts of the list, a private host, a listed host on another path and a crates.io address
		const buildText = [
			"repositories {",
			'  maven { url = uri("https://repo.maven.apache.org/maven2/") }',
			'  maven { url = uri("https://plugins.gradle.org/m2/") }',
			'  maven { url = uri("https://nexus.acme.example/repository/releases") }',
			'  maven { url = uri("https://repo.maven.apache.org/snapshots/") }',
			'  ivy { url = uri("https://crates.io/api/v1/crates") }',
			"}",
		].join("\n")
		expect(maskMavenText(buildText)).toBe(
			[
				"repositories {",
				'  maven { url = uri("https://repo.maven.apache.org/maven2/") }',
				'  maven { url = uri("https://plugins.gradle.org/m2/") }',
				`  maven { url = uri("${ADDRESS_MASK}") }`,
				`  maven { url = uri("${ADDRESS_MASK}") }`,
				`  ivy { url = uri("${ADDRESS_MASK}") }`,
				"}",
			].join("\n"),
		)
	})

	test("reads an address whose colon and slashes a backslash escapes", () => {
		// a properties file escapes each colon, and it can escape a slash too
		const toProperties = (releasesAddress: string): string =>
			`distributionUrl=https\\://services.gradle.org/distributions/gradle-8.10-bin.zip\nreleases=${releasesAddress}`
		for (const escapedAddress of [
			"https\\://nexus.acme.example/repository/releases",
			"https\\:\\/\\/nexus.acme.example/repository/releases",
			"https\\://services.gradle.org\\:8443/distributions",
			"git@git.acme.example\\:orders.git",
		]) {
			expect(maskMavenText(toProperties(escapedAddress))).toBe(toProperties(ADDRESS_MASK))
		}
	})

	test("keeps a quoted list of public addresses and masks a list with a private one", () => {
		// a pom.xml names each schema and the file that defines it in one attribute
		const toSchemaLocation = (schemaFileAddress: string): string =>
			`xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 ${schemaFileAddress}"`
		const publicLocation = toSchemaLocation("http://maven.apache.org/xsd/maven-4.0.0.xsd")
		expect(maskMavenText(publicLocation)).toBe(publicLocation)
		expect(maskMavenText(toSchemaLocation("https://nexus.acme.example/maven-4.0.0.xsd"))).toBe(
			`xsi:schemaLocation="${ADDRESS_MASK}"`,
		)
	})

	test("reads a long run of address characters in linear time", () => {
		// 200 KB of each crafted run, which a nested search would read in quadratic time
		const longRuns = ["a".repeat(200_000), "a@".repeat(100_000), `https://${")".repeat(200_000)}`]
		const startedAt = performance.now()
		for (const longRun of longRuns) {
			maskPrivateRepositoryText(longRun)
		}
		expect(performance.now() - startedAt).toBeLessThan(500)
	})
})

// mask a Cargo text as a private repository's read does
function maskPrivateRepositoryText(unmaskedText: string): string {
	return maskDependencyAddresses({
		unmaskedText,
		publicHosts: CARGO_PUBLIC_HOSTS,
		shouldKeepGitHubAddresses: false,
	})
}

// mask a Cargo text as a public repository's read does
function maskPublicRepositoryText(unmaskedText: string): string {
	return maskDependencyAddresses({
		unmaskedText,
		publicHosts: CARGO_PUBLIC_HOSTS,
		shouldKeepGitHubAddresses: true,
	})
}

// mask a Maven or Gradle text as a private repository's read does
function maskMavenText(unmaskedText: string): string {
	return maskDependencyAddresses({
		unmaskedText,
		publicHosts: MAVEN_PUBLIC_HOSTS,
		shouldKeepGitHubAddresses: false,
	})
}
