// the tests of the placeholders themselves: one placeholder for one name, and the real name in its place for a person
import { afterEach, describe, expect, test } from "bun:test"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	collectServerPlaceholders,
	createServerPlaceholders,
	hasServerPlaceholder,
	keepServerNames,
	pickServerNames,
	restoreFindingServerNames,
	restoreServerNames,
	type ServerNames,
	toSpokenEvidence,
	toSpokenServerNames,
} from "./serverPlaceholders"

test("collect each placeholder once and ignore ordinary path identifiers", () => {
	expect(
		collectServerPlaceholders(["Private-server-aaaaaaaa/path-deadbeef", "private-server-AAAAAAAA", "path-12345678"]),
	).toEqual(["private-server-aaaaaaaa", "path-deadbeef"])
})

describe("the placeholders of a repository", () => {
	afterEach(saveEnvSettings(["BETTER_AUTH_SECRET"]))

	test("one name has one placeholder in each run, and another name, kind or repository has another one", () => {
		const nexusPlaceholder = createServerPlaceholders(1).toServerPlaceholder("private-server", "nexus.acme.example")
		expect(nexusPlaceholder).toMatch(/^private-server-[\da-f]{8}$/)
		expect(createServerPlaceholders(1).toServerPlaceholder("private-server", "nexus.acme.example")).toBe(
			nexusPlaceholder,
		)

		// another host, a path of the same name and another repository
		const serverPlaceholders = createServerPlaceholders(1)
		expect(serverPlaceholders.toServerPlaceholder("private-server", "nuget.acme.example")).not.toBe(nexusPlaceholder)
		expect(serverPlaceholders.toServerPlaceholder("path", "nexus.acme.example")).toMatch(/^path-[\da-f]{8}$/)
		expect(createServerPlaceholders(2).toServerPlaceholder("private-server", "nexus.acme.example")).not.toBe(
			nexusPlaceholder,
		)
	})

	test("a placeholder needs the app's secret, so nobody finds a name by hashing a list of names", () => {
		const nexusPlaceholder = createServerPlaceholders(1).toServerPlaceholder("private-server", "nexus.acme.example")
		Bun.env.BETTER_AUTH_SECRET = "another-test-secret"
		expect(createServerPlaceholders(1).toServerPlaceholder("private-server", "nexus.acme.example")).not.toBe(
			nexusPlaceholder,
		)

		// an app with no secret makes no placeholder that somebody could guess
		Bun.env.BETTER_AUTH_SECRET = ""
		expect(() => createServerPlaceholders(1).toServerPlaceholder("private-server", "nexus.acme.example")).toThrow(
			"BETTER_AUTH_SECRET",
		)
	})

	test("two spellings of a host are one name, and two spellings of a path are two", () => {
		const { toServerPlaceholder, realNames } = createServerPlaceholders(1)
		const nexusPlaceholder = toServerPlaceholder("private-server", "Nexus.Acme.Example")
		expect(toServerPlaceholder("private-server", "nexus.acme.example")).toBe(nexusPlaceholder)
		expect(realNames.get(nexusPlaceholder)).toBe("Nexus.Acme.Example")
		expect(toServerPlaceholder("path", "Kit")).not.toBe(toServerPlaceholder("path", "kit"))
	})

	test("a placeholder that two names share has no real name, and a placeholder gets no placeholder of its own", () => {
		// two hosts of repository 1 whose signatures start with the same eight characters under this secret
		Bun.env.BETTER_AUTH_SECRET = "server-test-secret"
		const { toServerPlaceholder, realNames } = createServerPlaceholders(1)
		const sharedPlaceholder = toServerPlaceholder("private-server", "nexus92224.acme.example")
		expect(realNames.get(sharedPlaceholder)).toBe("nexus92224.acme.example")
		expect(toServerPlaceholder("private-server", "nexus119218.acme.example")).toBe(sharedPlaceholder)
		expect(toServerPlaceholder("private-server", "nexus92224.acme.example")).toBe(sharedPlaceholder)
		expect(realNames.has(sharedPlaceholder)).toBe(false)

		// leave a placeholder as it is
		expect(toServerPlaceholder("private-server", sharedPlaceholder)).toBe(sharedPlaceholder)
	})

	test("a host below a private one is private, and a domain above one holds a private host", () => {
		const { toServerPlaceholder, isPrivateHost, hasHostInDomain } = createServerPlaceholders(1)
		toServerPlaceholder("private-server", "nexus.acme.example")
		expect([isPrivateHost("NEXUS.acme.example"), isPrivateHost("eu.nexus.acme.example")]).toEqual([true, true])
		expect([isPrivateHost("acme.example"), isPrivateHost("docs.acme.example")]).toEqual([false, false])
		expect([hasHostInDomain("acme.example"), hasHostInDomain("example.org")]).toEqual([true, false])
	})
})

describe("the real names of a text's placeholders", () => {
	const { toServerPlaceholder, realNames } = createServerPlaceholders(1)
	const serverPlaceholder = toServerPlaceholder("private-server", "nexus.acme.example")
	const pathPlaceholder = toServerPlaceholder("path", "repository/releases")
	const nugetServerPlaceholder = toServerPlaceholder("private-server", "nuget.acme.example")

	test("a finding keeps the names of the placeholders in its texts and no other", () => {
		expect(
			pickServerNames([`Use https://${serverPlaceholder}/x.`, null, undefined, "No placeholder."], realNames),
		).toEqual({
			[serverPlaceholder]: "nexus.acme.example",
		})
		// read a placeholder after an escaped slash and one that starts with a capital letter
		expect(
			pickServerNames([`https:\\u002F\\u002F${nugetServerPlaceholder}`, pathPlaceholder.replace("p", "P")], realNames),
		).toEqual({
			[nugetServerPlaceholder]: "nuget.acme.example",
			[pathPlaceholder]: "repository/releases",
		})
		// a text with no placeholder and a placeholder that nobody knows keep nothing
		expect(pickServerNames(["No placeholder.", "private-server-00000000"], realNames)).toBeNull()
	})

	test("a finding keeps the names of all its text beside those it has, and gets no list without a placeholder", () => {
		// a placeholder in a nested text, and a name whose placeholder is in no text now
		const findingWithPlaceholders: { fix: string; sites: { text: string }[]; privateServerPlaceholders?: ServerNames } =
			{
				fix: `Use https://${serverPlaceholder}.`,
				sites: [{ text: `https://github.com/${pathPlaceholder}` }],
				privateServerPlaceholders: { [nugetServerPlaceholder]: "nuget.acme.example" },
			}
		keepServerNames(findingWithPlaceholders, realNames)
		expect(findingWithPlaceholders.privateServerPlaceholders).toEqual({
			[nugetServerPlaceholder]: "nuget.acme.example",
			[serverPlaceholder]: "nexus.acme.example",
			[pathPlaceholder]: "repository/releases",
		})

		// a finding with no placeholder, and one of a repository with no private server
		const findingWithoutPlaceholder: { fix: string; privateServerPlaceholders?: ServerNames } = {
			fix: "Use one query.",
		}
		keepServerNames(findingWithoutPlaceholder, realNames)
		keepServerNames(findingWithoutPlaceholder, undefined)
		expect(findingWithoutPlaceholder).toEqual({ fix: "Use one query." })
	})

	test("a finding's row has the real names in all its text and no list of them", () => {
		const fixText = `Use https://${serverPlaceholder}.`
		const serverNames = pickServerNames([serverPlaceholder], realNames)
		expect(
			restoreFindingServerNames({ title: null, fix: fixText, endLine: 3, privateServerPlaceholders: serverNames }),
		).toEqual({
			title: null,
			fix: "Use https://nexus.acme.example.",
			endLine: 3,
		})
		// a row from before the placeholders keeps its text
		expect(restoreFindingServerNames({ fix: fixText, privateServerPlaceholders: null })).toEqual({ fix: fixText })
	})

	test("a person reads the real name of a known placeholder in any letter case", () => {
		const serverNames = pickServerNames([serverPlaceholder, pathPlaceholder], realNames)
		const modelText = `Private${serverPlaceholder.slice(7)} serves https://${serverPlaceholder}:8081/${pathPlaceholder}/kit.tgz and https://private-server-00000000.`
		expect(restoreServerNames(modelText, serverNames)).toBe(
			"nexus.acme.example serves https://nexus.acme.example:8081/repository/releases/kit.tgz and https://private-server-00000000.",
		)
		// a finding from before the placeholders stores no name
		expect(restoreServerNames(modelText, null)).toBe(modelText)
	})

	test("an address holds a placeholder, and the id of a drawing's path is none", () => {
		for (const modelText of [
			`https://${serverPlaceholder}`,
			`https://github.com/${pathPlaceholder}`,
			`git@github.com:${pathPlaceholder}`,
			`\\\\build\\${pathPlaceholder}`,
			`https%3A%2F%2Fgithub.com%2F${pathPlaceholder}`,
		]) {
			expect(hasServerPlaceholder(modelText)).toBe(true)
		}
		expect(hasServerPlaceholder('<path id="path-1a2b3c4d" d="M0 0" />')).toBe(false)
		expect(hasServerPlaceholder("private-server-names path-of-files")).toBe(false)
	})

	test.each([
		[
			`Add https://${serverPlaceholder}/${pathPlaceholder} as a source.`,
			"Add your private package server as a source.",
		],
		[
			`Add "https://[hidden]@${serverPlaceholder}:8081/${pathPlaceholder}/kit.tgz".`,
			'Add "your private package server".',
		],
		[
			`It installs from git+ssh://git@${serverPlaceholder}/${pathPlaceholder}#v1.2.0.`,
			"It installs from your private package server.",
		],
		[`It clones git@github.com:${pathPlaceholder}, then stops.`, "It clones your private package server, then stops."],
		[`Set proxyHost=${serverPlaceholder}`, "Set proxyHost=your private package server"],
		[`(https://github.com/${pathPlaceholder}?sig=[hidden])`, "(your private package server)"],
	])("%s says the same words for a whole address", (modelText, spokenText) => {
		expect(toSpokenServerNames(modelText)).toBe(spokenText)
	})

	test("a script's evidence says the words in each nested text and keeps every other value", () => {
		const scriptEvidence = { fieldNotes: [`Use "https://${serverPlaceholder}".`], counts: { newCount: 2 }, note: null }
		expect(toSpokenEvidence(scriptEvidence)).toEqual({
			fieldNotes: ['Use "your private package server".'],
			counts: { newCount: 2 },
			note: null,
		})
	})

	test("a hostile text of the largest admitted size is read in linear time", () => {
		// 200 KB of each crafted run, which a nested search would read in quadratic time
		const startedAt = performance.now()
		for (const longRun of [
			"a@".repeat(100_000),
			"a://".repeat(50_000),
			"a.".repeat(100_000),
			"private-server-".repeat(13_000),
			`${serverPlaceholder}/`.repeat(8_000),
			`${serverPlaceholder}/${"(".repeat(200_000)}`,
			"path-00000000".repeat(15_000),
		]) {
			toSpokenServerNames(longRun)
			restoreServerNames(longRun, { [serverPlaceholder]: "nexus.acme.example" })
			hasServerPlaceholder(longRun)
		}
		expect(performance.now() - startedAt).toBeLessThan(2000)
	})
})
