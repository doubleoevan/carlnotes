// the tests of the Composer files that name a private package server or hold its credentials
import { describe, expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { PUBLIC_REPOSITORY, readTestModelFiles } from "./packageRepositoryTestFixtures"
import { toRedactedSecret } from "./secretValues"

describe("a Composer file of a private repository", () => {
	test.each([
		...["http-basic", "bearer", "custom-headers", "client-certificate"],
		...["github-oauth", "gitlab-oauth", "bitbucket-oauth", "gitlab-token", "forgejo-token"],
	])("is known by a %s table alone", (tableName) => {
		const credentialsText = `{"${tableName}":{"code.acme.example":{"token":"kettle"}}}`
		const modelFiles = readTestModelFiles("quality", new Map([["docker/auth.json", credentialsText]]))
		expect(modelFiles.get("docker/auth.json")).toMatch(
			new RegExp(
				`^\\{"${tableName}":\\{"private-server-[\\da-f]{8}":\\{"token":"${toRedactedSecret("kettle")}"\\}\\}\\}$`,
			),
		)
	})

	// a project whose settings name a server in an address, as the name of an entry and in a list of hosts
	const composerText = JSON.stringify(
		{
			name: "acme/shop",
			require: { php: "^8.3", "acme/pricing": "^2.1", "laravel/framework": "^12.0" },
			autoload: { "psr-4": { "Acme\\Pricing\\": "src/" } },
			repositories: [
				{ type: "composer", url: "https://packages.acme.example/php" },
				{ type: "vcs", url: "git@git.acme.example:billing/invoices.git" },
				{ type: "composer", url: "https://repo.packagist.com/acme/" },
				{ type: "composer", url: "https://repo.packagist.org" },
			],
			config: {
				"http-basic": {
					"packages.acme.example": { username: "deploy", password: "kettle" },
					satis: { username: "ci" },
				},
				"github-domains": ["github.acme.example"],
			},
			scripts: { test: ["@php artisan test"] },
		},
		null,
		2,
	)

	test.each(inspectionKinds)("reaches a %s model with its servers and credentials hidden", (inspectionKind) => {
		const snapshotFiles = new Map([
			["composer.json", composerText],
			["composer.local.json", '{ "repositories": [{ "type": "composer", "url": "https://satis.acme.example" }] }'],
		])
		const modelText = [...readTestModelFiles(inspectionKind, snapshotFiles).values()].join("\n")
		expect(modelText).not.toMatch(/acme\.example|"satis"|php"\n|\/acme\/|billing|deploy|kettle/)

		// expect the packages, the namespace, the public registry and each line to stay
		for (const expectedText of [
			'"acme/pricing": "^2.1"',
			"Acme\\\\Pricing\\\\",
			"https://repo.packagist.org",
			'"^8.3"',
		]) {
			expect(modelText).toContain(expectedText)
		}
		expect(modelText).toMatch(/https:\/\/private-server-[\da-f]{8}\/path-[\da-f]{8}"/)
		expect(modelText).toMatch(/https:\/\/repo\.packagist\.com\/path-[\da-f]{8}\//)
		expect(modelText.split("\n")).toHaveLength(composerText.split("\n").length + 1)
	})

	test("hides a server in each of Composer's other files, and keeps what a dependency is pinned to", () => {
		// a lockfile with a public package, a private one and its mirror, a package server's own file and the credentials
		const packageCommit = "888b8809e1a74a0e4f1d5c7a7c4f0a3a1b2c3d4e"
		const lockText = JSON.stringify({
			packages: [
				{
					name: "drupal/token",
					version: "1.15.0",
					dist: { url: "https://ftp.drupal.org/files/projects/token-8.x-1.15.zip", shasum: packageCommit },
					"notification-url": "https://packages.drupal.org/8/downloads",
				},
				{
					name: "acme/core",
					version: "dev-main",
					source: { type: "git", url: "git@git.acme.example:team/core.git", reference: packageCommit },
					dist: {
						url: `https://git.acme.example/api/v4/projects/team%2Fcore/archives/core.zip?sha=${packageCommit}`,
						mirrors: [{ url: "https://repo.packagist.com/acme-shop/dists/%package%/r%reference%.%type%" }],
					},
				},
			],
		})
		const satisText = JSON.stringify({
			homepage: "https://satis.acme.example",
			repositories: [{ type: "vcs", url: "https://git.acme.example/team/core" }],
			require: { "acme/core": "*" },
			archive: { directory: "dist", "prefix-url": "https://cdn.acme.example/satis" },
		})
		const credentialsText = JSON.stringify({
			"http-basic": { "composer.acme.example": { username: "kettle", password: 'ket"tle' } },
			bearer: { "repo.packagist.com": "kettle" },
		})

		// a file that no package manager reads stays as it is written
		const shopText = '{ "shops": [{ "url": "https://shop.acme.example" }] }'
		const snapshotFiles = new Map([
			["api/composer.lock", lockText],
			["build/satis.json", satisText],
			["ci/auth.json", credentialsText],
			["composer.local.json", '{ "repositories": [{ "url": "https://ci:kettle%40x@composer.acme.example/v2" }] }'],
			["resources/shops.json", shopText],
		])
		const modelFiles = readTestModelFiles("quality", snapshotFiles)
		expect(modelFiles.get("resources/shops.json")).toBe(shopText)
		modelFiles.delete("resources/shops.json")

		// expect no server, no private path and no credential
		const modelText = [...modelFiles.values()].join("\n")
		expect(modelText).not.toMatch(/acme\.example|acme-shop|team|ket/)
		for (const expectedText of [
			"https://ftp.drupal.org/files/projects/token-8.x-1.15.zip",
			"https://packages.drupal.org/8/downloads",
			`"reference":"${packageCommit}"`,
			'"acme/core":"*"',
			"repo.packagist.com",
		]) {
			expect(modelText).toContain(expectedText)
		}
	})

	test("names one server alike in an address, an entry's name and a list, for each setting that holds a host", () => {
		// write one host into an address and into each setting that holds a host
		const toHostSettings = (serverHost: string): string =>
			JSON.stringify({
				repositories: [{ type: "composer", url: `https://${serverHost}` }],
				config: {
					"http-basic": { [serverHost]: {} },
					bearer: { [serverHost]: "" },
					"custom-headers": { [`${serverHost}:8443`]: [] },
					"client-certificate": { [serverHost]: {} },
					"github-domains": ["github.com", serverHost],
					"github-oauth": { [serverHost]: "" },
					"gitlab-domains": [serverHost],
					"gitlab-oauth": { [serverHost]: "" },
					"gitlab-token": { [serverHost]: {} },
					"forgejo-domains": [serverHost],
					"forgejo-token": { [serverHost]: {} },
					"bitbucket-oauth": { [serverHost]: {} },
					"secure-svn-domains": [serverHost],
				},
			})
		const snapshotFiles = new Map([["composer.json", toHostSettings("code.acme.example")]])
		const modelText = readTestModelFiles("quality", snapshotFiles).get("composer.json") ?? ""
		const serverPlaceholder = /private-server-[\da-f]{8}/.exec(modelText)?.[0] ?? ""
		expect(modelText).toBe(toHostSettings(serverPlaceholder))

		// hide the server that a setting names without an address. a public repository keeps the name
		const settingsText = '{ "config": { "bearer": { "code.acme.example": "" } }, "require": {} }'
		const settingsFiles = new Map([["composer.json", settingsText]])
		expect(readTestModelFiles("quality", settingsFiles).get("composer.json")).toContain(serverPlaceholder)
		expect(readTestModelFiles("quality", settingsFiles, PUBLIC_REPOSITORY).get("composer.json")).toBe(settingsText)
	})
})
