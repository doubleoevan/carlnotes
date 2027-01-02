// the email of an offer, on a disposable database with a stubbed email provider.
// the email names the repository and the grades, and nothing of Security's report
import { expect } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { eq } from "drizzle-orm"
import {
	type OfferedRepositoryFixture,
	stubGitHubRepositoryReader,
	toTestReportCard,
	withOfferedRepository,
} from "./topicTransferTestFixtures"
import { createTransferOffer } from "./transferOffers"

setUpInspectionRecoveryTests()

// offer all four Inspections, and return the one email that was sent
async function offerAllInspections({
	senderUserId,
	topicIdByInspectionKind,
	sentEmails,
}: OfferedRepositoryFixture): Promise<{ subject: string | undefined; emailText: string }> {
	const offerRefusal = await createTransferOffer({
		senderUserId,
		topicId: topicIdByInspectionKind.performance,
		offerPayload: { topicIds: Object.values(topicIdByInspectionKind), recipient: { email: "jo@example.com" } },
	})
	expect(offerRefusal).toBeNull()
	expect(sentEmails).toHaveLength(1)
	const { to, emailKind, subject, emailContent, plainTextContent } = sentEmails[0] ?? {}
	expect({ to, emailKind }).toEqual({ to: "jo@example.com", emailKind: "topic-transfer" })
	return { subject, emailText: `${emailContent}\n${plainTextContent}` }
}

// give each Inspection its own score, so that each grade in the email belongs to one report
async function storeReportScores({ topicIdByInspectionKind }: OfferedRepositoryFixture): Promise<void> {
	const inspectionScoreByTopicId = {
		[topicIdByInspectionKind.performance]: 81,
		[topicIdByInspectionKind.quality]: null,
		[topicIdByInspectionKind.upgrades]: 74.5,
		[topicIdByInspectionKind.security]: 13,
	}
	for (const [topicId, inspectionScore] of Object.entries(inspectionScoreByTopicId)) {
		await db
			.update(inspections)
			.set({ reportCard: { ...toTestReportCard(0), score: inspectionScore } })
			.where(eq(inspections.topicId, topicId))
	}
}

isolatedDatabaseTest("the email names the repository and every grade but Security's", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		await storeReportScores(offeredRepository)
		const { subject, emailText } = await offerAllInspections(offeredRepository)

		// expect Security to be named without its grade
		expect(subject).toEndWith("offers you the inspection of sample/fixture")
		expect(emailText).toContain("Performance 81% · Code Quality 1 open issue · Tech Stack 74.50%")
		expect(emailText).toContain("A Security inspection is included. Sign in to see it.")
		expect(emailText).not.toContain("13%")
	})
})

// what GitHub returns about the repository, and what the app has stored about it
const hiddenRepositoryCases: [string, { githubVisibility: string | Error; storedVisibility?: string }][] = [
	["is stored as private", { githubVisibility: "public", storedVisibility: "private" }],
	["turned private", { githubVisibility: "private" }],
	["is gone for a visitor", { githubVisibility: new RepositoryReadError("notFound", "missing") }],
	["can't be read because GitHub fails", { githubVisibility: new RepositoryReadError("failed", "down") }],
]
for (const [caseTitle, { githubVisibility, storedVisibility }] of hiddenRepositoryCases) {
	isolatedDatabaseTest(`the email names nothing about a repository that ${caseTitle}`, async () => {
		quietErrorReports()
		await withOfferedRepository(async (offeredRepository) => {
			// store the grades and the app's own visibility, and stub the visibility that GitHub reports
			await storeReportScores(offeredRepository)
			stubGitHubRepositoryReader(githubVisibility)
			if (storedVisibility) {
				await db
					.update(inspectionRepositories)
					.set({ repositoryVisibility: storedVisibility })
					.where(eq(inspectionRepositories.ownerId, offeredRepository.senderUserId))
			}

			// expect neither the subject nor the text to name the repository, a grade or a kind
			const { subject, emailText } = await offerAllInspections(offeredRepository)
			expect(subject).toEndWith("offers you an inspection on CarlNotes")
			expect(emailText).not.toMatch(/sample|fixture|Performance|Security|open issue/)
		})
	})
}
