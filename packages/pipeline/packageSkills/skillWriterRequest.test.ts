// the request that the writer of Skill entries gets: instructions for the package's registry, then the evidence
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	type SkillEvidence,
	type SkillRegistry,
	skillPackageFromKey,
	skillRegistryIds,
} from "@carlnotes/contracts/packageSkills"
import * as litellmProxy from "@carlnotes/models/litellmProxy"
import * as models from "@carlnotes/models/models"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { prepareSkillProposals } from "./proposeSkillEntries"

const MAX_WRITER_REQUEST_BYTES = 36_000
// the longest text of a guide section, with three headings above the changes
const LONGEST_SECTION_TEXT = `${`# ${"Upgrade ".repeat(37)}\n`.repeat(3)}${'- removed "Client.open"\n'.repeat(104)}`
// a section of a Swift guide also has the declarations of the names that the guide mentions
const LONGEST_SWIFT_SECTION_TEXT = "public func open(_ name: String) throws -> Client\n".repeat(240)
const MODEL_PRICES = {
	inputCostPerToken: 4e-6,
	cacheReadInputTokenCost: 0.2e-6,
	cacheCreationInputTokenCost: 5e-6,
	outputCostPerToken: 20e-6,
}

const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
afterEach(() => {
	mock.restore()
	restoreEnvSettings()
})

// a phrase of each rule, and the registries whose requests have the rule
const RULE_PHRASES_WITH_REGISTRIES: [phrase: string, registries: SkillRegistry[]][] = [
	["packagePart", ["pypi", "go", "cargo", "nuget", "rubygems"]],
	["composite literals", ["go"]],
	["trait implementation", ["cargo"]],
	["diagnostic:missingMember", ["swift"]],
	["peerPackages", [...skillRegistryIds]],
]

test.each(skillRegistryIds)(
	"a request for %s has the rules of its registry and stays within the size limit",
	async (registry) => {
		const sectionText = registry === "swift" ? LONGEST_SWIFT_SECTION_TEXT : LONGEST_SECTION_TEXT
		const { instructionsText, requestBytes } = await readWriterRequestParts(toGuideSection(registry, sectionText))
		for (const [rulePhrase, ruleRegistries] of RULE_PHRASES_WITH_REGISTRIES) {
			expect({ phrase: rulePhrase, isPresent: instructionsText.includes(rulePhrase) }).toEqual({
				phrase: rulePhrase,
				isPresent: ruleRegistries.includes(registry),
			})
		}
		expect(requestBytes).toBeLessThanOrEqual(MAX_WRITER_REQUEST_BYTES)
	},
)

test("every section of a registry shares one cached block of instructions", async () => {
	const removalRequest = await readWriterRequestParts(toGuideSection("go", "Client.Open was removed."))
	const fixesRequest = await readWriterRequestParts(
		toGuideSection("go", "### Fixes\n- Parse now rejects an empty text."),
	)
	expect(removalRequest.cacheControl).toEqual({ type: "ephemeral" })
	expect(fixesRequest.instructionsText).toBe(removalRequest.instructionsText)

	// the evidence comes after the cached block
	expect(removalRequest.instructionsText).not.toContain("Client.Open was removed.")
	expect(removalRequest.evidenceText).toStartWith("\nEvidence\n")
	expect(removalRequest.evidenceText).toContain("Client.Open was removed.")
	expect(removalRequest.evidenceText).not.toContain("fixesOnly")
	expect(fixesRequest.evidenceText).toContain('"fixesOnly":true')
})

// a section about the newest version of a package named acme
function toGuideSection(registry: SkillRegistry, sectionText: string): SkillEvidence {
	const packageKeyByRegistry: Partial<Record<SkillRegistry, string>> = {
		npm: "acme",
		go: "go:example.org/acme/v2",
		maven: "maven:org.acme:acme",
		composer: "composer:acme/acme",
		swift: "swift:github.com/acme/acme",
	}
	const versionPrefix = registry === "go" ? "v" : ""
	const newestVersion = `${versionPrefix}2.0.0`
	return {
		...skillPackageFromKey(packageKeyByRegistry[registry] ?? `${registry}:acme`),
		url: "https://example.org/changelog",
		text: `## ${newestVersion}\n${sectionText}`,
		version: newestVersion,
		versions: [`${versionPrefix}1.0.0`, newestVersion],
	}
}

type WriterRequestParts = {
	instructionsText: string
	cacheControl: unknown
	evidenceText: string
	requestBytes: number
}

// the parts of the request that the writer gets for a section
async function readWriterRequestParts(guideSection: SkillEvidence): Promise<WriterRequestParts> {
	Bun.env.LITELLM_BASE_URL = "http://127.0.0.1:1"
	Bun.env.LITELLM_MASTER_KEY = "test-key"
	spyOn(litellmProxy, "readLiteLLMModelPrices").mockResolvedValue(MODEL_PRICES)
	spyOn(litellmProxy, "configuredModelId").mockReturnValue("anthropic/claude-opus-5-6")
	const fetchLiteLLMModelSpy = spyOn(models, "fetchLiteLLMModel").mockResolvedValue(new Response(null, { status: 503 }))

	// the model responds with an error, because the test reads only the request
	const writerRequest = await prepareSkillProposals(guideSection)
	await expect(writerRequest?.send(AbortSignal.timeout(1_000))).rejects.toThrow("Skill writer HTTP 503")
	const requestBody = String(fetchLiteLLMModelSpy.mock.lastCall?.[1]?.body)
	const [instructionsBlock, evidenceBlock] = JSON.parse(requestBody).messages[0].content
	return {
		instructionsText: String(instructionsBlock.text),
		cacheControl: instructionsBlock.cache_control,
		evidenceText: String(evidenceBlock.text),
		requestBytes: Buffer.byteLength(requestBody),
	}
}
