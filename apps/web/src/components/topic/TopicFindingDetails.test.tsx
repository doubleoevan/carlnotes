// tests for the Skill row of a Finding's popup, which is above the Topic's row. the Skill row has a button only for a
// podcast episode or a film that the Skill has
import { expect, test } from "bun:test"
import type { FindingSkill, TopicFinding } from "@carlnotes/contracts/findings"
import { toTestTopicFinding } from "@carlnotes/contracts/topicFeedTestFixtures"
import { VOICE_CHAT_CONFIGURATION_QUERY_KEY } from "@carlnotes/core/hooks/useTopicScanNotePlayback"
import { RELEASES_STORY_TOPIC, VITE_STORY_SKILL } from "@carlnotes/core/lib/releasesTopicStories"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import { LinkOpenerContext } from "@/components/common/AnchorLink"
import { TopicFindingDetails } from "./TopicFindingDetails"

// render the popup's details for a visitor, on the site or in an embedded host
function renderFindingDetails({
	findingFields,
	isInHost,
}: {
	findingFields: Partial<TopicFinding>
	isInHost?: boolean
}): Promise<string> {
	const queryClient = new QueryClient()
	queryClient.setQueryData(VOICE_CHAT_CONFIGURATION_QUERY_KEY, false)
	return renderWithRouter(
		<QueryClientProvider client={queryClient}>
			<LinkOpenerContext.Provider value={isInHost ? () => {} : null}>
				<TopicFindingDetails resource={toTestTopicFinding(findingFields)} topic={RELEASES_STORY_TOPIC} />
			</LinkOpenerContext.Provider>
		</QueryClientProvider>,
	)
}

// returns the html of the popup's Skill row, which is above the Topic's row
async function renderSkillRow({
	skillFields,
	isInHost,
}: {
	skillFields?: Partial<FindingSkill>
	isInHost?: boolean
} = {}): Promise<string> {
	const findingSkill = { ...VITE_STORY_SKILL, ...skillFields }
	const findingDetailsHtml = await renderFindingDetails({ findingFields: { skill: findingSkill }, isInHost })
	return findingDetailsHtml.slice(findingDetailsHtml.indexOf(">Skill<"), findingDetailsHtml.indexOf(">Topic<"))
}

test("a visitor sees the Skill above the Topic, and may play the Skill's podcast episode and open the Skill's film", async () => {
	const skillRow = await renderSkillRow()
	expect(skillRow).toContain("Vite: Releases &amp; Upgrades")
	expect(skillRow.match(/href="\/topics\/skill-vite\/vite-releases-upgrades"/g)).toHaveLength(2)
	expect(skillRow).toContain('aria-label="Play episode 4"')
	expect(skillRow).toContain('aria-label="E3, Open film"')
})

test("a Skill shows no button before its first podcast episode and its first film", async () => {
	const newSkillRow = await renderSkillRow({
		skillFields: { latestPodcastEpisode: null, latestTopicVideoPodcastEpisode: null },
	})
	expect(newSkillRow).toContain("Vite: Releases &amp; Upgrades")
	expect(newSkillRow).not.toContain("<button")

	// a podcast episode without a film
	const audioOnlySkillRow = await renderSkillRow({ skillFields: { latestTopicVideoPodcastEpisode: null } })
	expect(audioOnlySkillRow).toContain('aria-label="Play episode 4"')
	expect(audioOnlySkillRow).not.toContain("Open film")
})

test("a Finding without a Skill shows the Topic's row alone", async () => {
	const findingDetailsHtml = await renderFindingDetails({ findingFields: {} })
	expect(findingDetailsHtml).toContain(">Topic<")
	expect(findingDetailsHtml).not.toContain(">Skill<")
})

test("an embedded host shows the Skill without the play button and the film button", async () => {
	const skillRow = await renderSkillRow({ isInHost: true })
	expect(skillRow).toContain("Vite: Releases &amp; Upgrades")
	expect(skillRow).not.toContain("<button")
})
