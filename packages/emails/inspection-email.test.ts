// inspection email tests: the subject, the counts, the summary of the repository and the commit, the Inspection
// Findings linked to GitHub with their text unlinked and escaped, the podcast episode's cover, and never a link to a
// media file
import { expect, test } from "bun:test"
import InspectionEmail, {
	type InspectionEmailProps,
	renderInspectionEmail,
	renderInspectionEmailText,
	toInspectionEmailSubject,
} from "./inspection-email"

// the preview's props, which link the app, the Topic, the podcast episode's page, and the unsubscribe link
const inspectionEmailProps: InspectionEmailProps = InspectionEmail.PreviewProps

test("the subject names the inspection kind, the repository, and the new and fixed counts", () => {
	expect(toInspectionEmailSubject(inspectionEmailProps)).toBe(
		"Health Code Performance Inspection of Carlnotes: 11 new, 38 fixed",
	)
})

test("the heading and podcast lines name the inspection kind and the Health Code podcast", async () => {
	const html = await renderInspectionEmail(inspectionEmailProps)
	expect(html).toContain("Health Code Performance Inspection of Carlnotes")
	expect(html).toContain("Health Code podcast with Carl and Vienna")
	expect(html).toContain("Carl and Vienna walk through performance issues in ")
})

test("the intro gives the new count, then the other nonzero counts", async () => {
	const text = await renderInspectionEmailText(inspectionEmailProps)
	expect(text).toContain("Carl's inspection found 11 new issues worth your time on")
	expect(text).toContain(" with 10 still open and 38 fixed.")
})

test("the Inspection summary links the repository and the commit on GitHub", async () => {
	const html = await renderInspectionEmail(inspectionEmailProps)
	expect(html).toContain("Carl&#x27;s notes")
	expect(html).toContain('href="https://github.com/doubleoevan/carlnotes"')
	expect(html).toContain(
		'href="https://github.com/doubleoevan/carlnotes/commit/d68c6d2f6f1ed58098915f82b55ae54c039477eb"',
	)
	expect(html).toContain("docs: show fixed issues in the Health Code release")
})

test("each Inspection Finding links its lines on GitHub, with its title or symbol, its file path, and its impact", async () => {
	// the preview's first Inspection Finding, with a title, and its third, without one
	const html = await renderInspectionEmail(inspectionEmailProps)
	const [firstInspectionFinding, , thirdInspectionFinding] = inspectionEmailProps.inspectionFindings

	// the titled Inspection Finding shows its title, file path and impact, and the other its symbol, each linked to its
	// lines
	expect(html).toContain(`href="${firstInspectionFinding?.permalink}"`)
	expect(html).toContain("Topic page loads every podcast episode row")
	expect(html).toContain("apps/api/podcast/podcastEpisodeRows.ts · High impact")
	expect(html).toContain(`href="${thirdInspectionFinding?.permalink}"`)
	expect(html).toContain("loadChatTurns")
})

test("an Inspection Finding's url and markup show as text that no mail client links", async () => {
	// an Inspection Finding whose title and mechanism hold a url and a tag
	const html = await renderInspectionEmail({
		...inspectionEmailProps,
		inspectionFindings: [
			{
				title: "Read evil.example.org first",
				impact: "medium",
				filePath: "src/page.ts",
				symbolName: "load",
				mechanism: 'Read <a href="https://evil.example.org">this</a> at https://evil.example.org/x first.',
				permalink: "https://github.com/acme/shop/blob/abc1234/src/page.ts#L1-L2",
			},
		],
	})

	// the url is unlinked, the tag is escaped, and no link leaves for it
	expect(html).toContain("evil[.]example[.]org")
	expect(html).toContain("&lt;a href=")
	expect(html).not.toContain("https://evil.example.org")
})

test("the email links pages and GitHub, shows the cover, and links no media file", async () => {
	// every link in the email outside GitHub
	const html = await renderInspectionEmail(inspectionEmailProps)
	const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1] ?? "")
	const appHrefs = new Set<string | undefined>(hrefs.filter((href) => !href.startsWith("https://github.com/")))

	// the app, the Topic, the podcast episode's page, and the unsubscribe link, and the cover image
	expect(appHrefs).toEqual(
		new Set([
			inspectionEmailProps.appUrl,
			inspectionEmailProps.topicUrl,
			`${inspectionEmailProps.topicUrl}#film`,
			inspectionEmailProps.podcastEpisodeUrl,
			inspectionEmailProps.unsubscribeUrl,
		]),
	)
	expect(html).toContain(`src="${inspectionEmailProps.podcastEpisodeCoverUrl}"`)
	expect(html).not.toMatch(/\.(mp3|m4a|mp4|webm|vtt)\b/)
})

test("an Inspection with no Inspection Findings says nothing new and links the podcast episode", async () => {
	const props = {
		...inspectionEmailProps,
		counts: { newCount: 0, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 },
		inspectionFindings: [],
	}
	const text = await renderInspectionEmailText(props)
	expect(toInspectionEmailSubject(props)).toBe("Health Code Performance Inspection of Carlnotes")
	expect(text).toContain("Carl's inspection found nothing new worth your time on")
	expect(text).toContain(`worth your time on ${props.topicName} ${props.topicUrl}.`)
	expect(await renderInspectionEmail(props)).toContain(`href="${inspectionEmailProps.podcastEpisodeUrl}"`)
})

test("each copy has its unsubscribe link", async () => {
	const html = await renderInspectionEmail(inspectionEmailProps)
	expect(html).toContain(`href="${inspectionEmailProps.unsubscribeUrl}"`)
	expect(html).toContain("Unsubscribe")
})

test("a partial report without a comparison or episode links the Topic and unsubscribe in both formats", async () => {
	// Strip optional results independently of the valid issues.
	const props = {
		...inspectionEmailProps,
		counts: null,
		podcastEpisodeTitle: undefined,
		podcastEpisodeUrl: undefined,
		podcastEpisodeCoverUrl: undefined,
	}
	expect(toInspectionEmailSubject(props)).toBe("Health Code Performance Inspection of Carlnotes")
	for (const rendered of [await renderInspectionEmail(props), await renderInspectionEmailText(props)]) {
		// check the report and unsubscribe links without suggesting a recording exists.
		expect(rendered).toContain("partial report")
		expect(rendered).toContain("comparison with the previous inspection was unavailable")
		expect(rendered).toContain(props.topicUrl ?? "missing topic")
		expect(rendered).toContain(props.unsubscribeUrl ?? "missing unsubscribe")
		expect(rendered).not.toContain("Health Code podcast")
		expect(rendered).not.toContain("11 new")
	}
})

test("the Inspection log keeps its customer name in public and restricted email", async () => {
	for (const inspectionEmail of [
		inspectionEmailProps,
		{ findingTitles: [], topicUrl: inspectionEmailProps.topicUrl },
	]) {
		// check both formats without treating the list title as a claim about the report
		for (const emailBody of [
			await renderInspectionEmail(inspectionEmail),
			await renderInspectionEmailText(inspectionEmail),
		]) {
			expect(emailBody).toContain("Audit log")
			expect(emailBody.replaceAll("Audit log", "")).not.toMatch(/\baudit\w*\b|certification|guarantee|inspection log/i)
		}
	}
})

test("use the file path for a module finding mailed before title generation", async () => {
	const inspectionFindings = inspectionEmailProps.inspectionFindings.map((finding) => ({
		...finding,
		title: null,
		symbolName: "<module>",
	}))
	const html = await renderInspectionEmail({ ...inspectionEmailProps, inspectionFindings })
	expect(html).not.toContain("&lt;module&gt;")
	expect(html).toContain("apps/api/podcast/podcastEpisodeRows.ts")
})
