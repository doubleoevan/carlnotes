// the privacy page's copy: what a profile page and a Topic Post make public, how visitors are counted and charted by
// place, and the policy that was there before
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { TRUST_SUBPROCESSORS } from "./subprocessors"
import { TRUST_BODY } from "./trust"

// the privacy page's source, whose markdown body is the policy
const privacyPageSource = readFileSync(join(import.meta.dir, "PrivacyPage.tsx"), "utf8")

test("the policy says a Café is public and what only its person sees", () => {
	expect(privacyPageSource).toContain("Your Café is a public page.")
	expect(privacyPageSource).toContain("Only you see your private and invite-only topics there")
})

test("the policy says an Open Mic post is as visible as its topic", () => {
	expect(privacyPageSource).toContain("An Open Mic post is as visible as its topic.")
	expect(privacyPageSource).toContain("A draft is visible only to you.")
})

test("the policy says Café and team visits are counted like topic views, with nothing set on the device", () => {
	expect(privacyPageSource).toContain("A Café and a team page count their visitors the same way.")
	expect(privacyPageSource).toContain("sets nothing on your device")
})

test("the policy says visitors are charted by place down to the postal code, with no IP address stored", () => {
	expect(privacyPageSource).toContain("Specials pages chart visits and plays by day and by place.")
	expect(privacyPageSource).toContain("the country, region, city, and postal code")
	expect(privacyPageSource).toContain("never your IP address")
})

test("the additions leave the existing policy whole", () => {
	expect(privacyPageSource).toContain("**Viewer and listener counts.** To show how many people view a topic")
	expect(privacyPageSource).toContain("Topics are private by default.")
	expect(privacyPageSource).toContain("We do not sell your personal information")
})

test("Health Code covers selected repositories and both token paths", () => {
	expect(privacyPageSource).toContain("read-only access to contents and metadata, plus push events")
	expect(privacyPageSource).toContain("Each private repository inspection uses a short-lived installation token")
	expect(privacyPageSource).toContain("installation token that we never store")
	expect(privacyPageSource).toContain("You don't need to connect GitHub for a public repository.")
	expect(privacyPageSource).toContain("public repositories with CarlNotes' own token")
	expect(privacyPageSource).not.toMatch(
		/the public repository('s code| of a Health Code Inspection)|public repositories only/i,
	)
})

test("inspection disclosures distinguish the payer, Security chat, audio and private reports", () => {
	// The inspection kind and the selected provider both matter for platform calls.
	expect(privacyPageSource).toContain("Every kind of Health Code Inspection")
	expect(privacyPageSource).toContain("keeps API data for up to 30 days and never uses it for training")
	expect(privacyPageSource).toContain("when you choose a GPT model")
	expect(privacyPageSource).toContain("Security inspection chat on Claude Opus")
	expect(privacyPageSource).toContain("chat on inspections other than Security when you use our key")

	// A customer's key covers code, while speech, email and public lookups have separate recipients.
	expect(privacyPageSource).toContain("Anthropic, OpenAI, AWS Bedrock or Google Vertex")
	expect(privacyPageSource).toContain(
		"every model call that reads your code, including chat, uses your account under your terms",
	)
	expect(privacyPageSource).toContain("Google still turns inspection episode scripts into audio")
	expect(privacyPageSource).toContain(
		"finding titles, a link to the Topic, and the podcast episode's cover, title and link",
	)
	expect(privacyPageSource).toContain("Exa receives the homepage URL and selected public links from the README")
	expect(privacyPageSource).toContain("Web searches in public inspection chat can send Exa package names")
})

test("inspection retention and production access distinguish private inspections", () => {
	expect(privacyPageSource).toContain("Encrypted inspection snapshots expire within 90 days")
	expect(privacyPageSource).toContain("Shared public repository snapshots keep their original expiry")
	expect(privacyPageSource).toContain("removes its private repository snapshots sooner")
	expect(privacyPageSource).toContain("keep inspection findings until you delete the inspection")
	expect(privacyPageSource).toContain("Production access is limited to the CarlNotes founder")
	expect(privacyPageSource).toContain("CarlNotes admin tools can't open private inspections.")
})

test("Privacy and Trust agree on Inspection recipients, retention and training", () => {
	const subprocessorNames = TRUST_SUBPROCESSORS.map(([subprocessorName]) => subprocessorName)
	for (const providerName of ["Anthropic", "OpenAI", "Google", "Fireworks AI"] as const) {
		expect(subprocessorNames).toContain(providerName)
		expect(privacyPageSource).toContain("| " + providerName + " |")
		expect(TRUST_BODY).toContain(providerName.split(" ")[0] as string)
	}
	// omit model trials from the published list of processors
	expect(subprocessorNames.join(" ")).not.toMatch(/\b(?:Gemini|GLM|Grok|xAI)\b/i)
	// Keep the account-only cache and abuse terms visible in both places.
	for (const pageText of [TRUST_BODY, privacyPageSource]) {
		for (const expectedText of [
			"When CarlNotes pays",
			"55 days",
			"24 hours",
			"30 days",
			"general model training",
			"abuse",
			"GPT",
		]) {
			expect(pageText).toContain(expectedText)
		}
		expect(pageText).not.toMatch(/Kept briefly|Not kept|\b(?:Gemini|GLM|Grok|xAI)\b/i)
	}
})
