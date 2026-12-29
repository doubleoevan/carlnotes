import { publishSkills } from "@carlnotes/pipeline/packageSkills/syncSkillPublications"

// Keep the publishing credential outside the Temporal worker and the API.
const { SKILLS_REPOSITORY, SKILLS_GITHUB_APP_CLIENT_ID, SKILLS_GITHUB_APP_PRIVATE_KEY } = Bun.env
await publishSkills(
	{ SKILLS_REPOSITORY, SKILLS_GITHUB_APP_CLIENT_ID, SKILLS_GITHUB_APP_PRIVATE_KEY },
	AbortSignal.timeout(220000),
)
