// inspection email tests: the subject, the repository, the commit, and the counts, the findings' text unlinked and
// escaped, and links to pages alone, never to a media file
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
		"Health Code Performance Inspection of acme/shop: 1 new, 3 fixed",
	)
})

test("the heading and podcast introduction name the inspection kind", async () => {
	const html = await renderInspectionEmail(inspectionEmailProps)
	expect(html).toContain("Health Code Performance Inspection of acme/shop")
	expect(html).toContain("Carl and Vienna walk through performance issues in ")
})

test("the email names the repository, the commit, and the nonzero counts", async () => {
	const text = await renderInspectionEmailText(inspectionEmailProps)
	expect(text).toContain("Carl checked acme/shop at commit abc1234.")
	expect(text).toContain("Issues: 1 new, 3 fixed, 2 still open.")
	expect(text).toContain("loadOrders in src/orders[.]ts")
})

test("a finding's url and markup show as text that no mail client links", async () => {
	// a finding whose mechanism holds a url and a tag
	const html = await renderInspectionEmail({
		...inspectionEmailProps,
		findings: [
			{
				impact: "high",
				filePath: "src/evil.example.org/page.ts",
				symbolName: "load",
				mechanism: 'Read <a href="https://evil.example.org">this</a> at https://evil.example.org/x first.',
			},
		],
	})

	// the url is unlinked, the tag is escaped, and no link leaves the app
	expect(html).toContain("evil[.]example[.]org")
	expect(html).toContain("&lt;a href=")
	expect(html).not.toContain("https://evil.example.org")
})

test("the email links the podcast episode's page and no media file", async () => {
	// every link in the email
	const html = await renderInspectionEmail(inspectionEmailProps)
	const hrefs = new Set([...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]))

	// the app, the Topic, the podcast episode's page, and the unsubscribe link, and nothing else
	expect(hrefs).toEqual(
		new Set([
			inspectionEmailProps.appUrl,
			inspectionEmailProps.topicUrl,
			inspectionEmailProps.podcastEpisodeUrl,
			inspectionEmailProps.unsubscribeUrl,
		]),
	)
	expect(html).not.toMatch(/\.(mp3|m4a|mp4|webm|vtt)\b/)
	expect(html).not.toContain("<img")
})

test("an Inspection with no findings names the repository and links the podcast episode", async () => {
	const props = {
		...inspectionEmailProps,
		counts: { newCount: 0, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 },
		findings: [],
	}
	const html = await renderInspectionEmail(props)
	expect(toInspectionEmailSubject(props)).toBe("Health Code Performance Inspection of acme/shop")
	expect(html).not.toContain("Issues:")
	expect(html).toContain("Carl checked acme/shop at commit abc1234.")
	expect(html).toContain(`href="${inspectionEmailProps.podcastEpisodeUrl}"`)
})

test("each copy has its unsubscribe link", async () => {
	const html = await renderInspectionEmail(inspectionEmailProps)
	expect(html).toContain(`href="${inspectionEmailProps.unsubscribeUrl}"`)
	expect(html).toContain("Unsubscribe")
})
