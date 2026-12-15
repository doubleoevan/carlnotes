// exercise the shared plan composition through the actual web checkmarked row adapter
import { expect, test } from "bun:test"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import { PlanCard } from "./PlanCard"

// Enterprise lists its own lines instead, which the last test checks
test("both billing intervals show AI sends on every brew plan and email only on Plus and Premium", async () => {
	const monthlyFunds = { free: "$2", plus: "$15", premium: "$35" }
	for (const plan of ["free", "plus", "premium"] as const) {
		for (const isYearly of [false, true]) {
			// read feature rows separately so the legitimate $200 yearly price is not mistaken for a ceiling
			const planCardHtml = await renderWithRouter(
				<PlanCard
					plan={plan}
					isYearly={isYearly}
					isHighlighted={false}
					signedInPlan={null}
					subscribedInterval={null}
				/>,
			)
			const planFeatureRows = [...planCardHtml.matchAll(/<li[\s\S]*?<\/li>/g)].map(([planFeatureRow]) => planFeatureRow)
			const aiChatFeatureRow = planFeatureRows.find((planFeatureRow) =>
				planFeatureRow.includes("Send AI chats to Carl to read for your topics"),
			)
			const emailFeatureRow = planFeatureRows.find((planFeatureRow) =>
				planFeatureRow.includes("Send emails to Carl to read for your topics"),
			)
			expect(planFeatureRows[1]).toContain("lucide-check")
			expect(planFeatureRows[1]).toContain(
				`<strong class="font-bold">${monthlyFunds[plan]} coffee fund a month</strong>`,
			)
			expect(planCardHtml.match(/coffee fund a month/g)).toHaveLength(1)
			expect(aiChatFeatureRow).toContain("lucide-check")
			if (plan === "free") {
				expect(emailFeatureRow).toBeUndefined()
			} else {
				expect(emailFeatureRow).toContain("lucide-check")
			}
			expect(planFeatureRows.join(" ").replace(/<[^>]*>/g, "")).not.toMatch(/200|send ceiling|daily send limit/i)
			expect(planCardHtml).toContain("Get started")
			expect(planCardHtml).not.toContain('href="/trust"')
		}
	}
})

// the free card reads its monthly budget and its scan estimate from the plans catalog, with no repository line
test("the free card shows a $2 monthly budget, about 20 scans a month, and no repository line", async () => {
	const planCardHtml = await renderWithRouter(
		<PlanCard plan="free" isYearly={false} isHighlighted={false} signedInPlan={null} subscribedInterval={null} />,
	)
	expect(planCardHtml).toContain("$2 coffee fund a month")
	expect(planCardHtml).toContain("About 20 Brews a month")
	expect(planCardHtml).not.toContain("Health Code Inspections")
})

// The shared card keeps the headline separate from its first checked benefit.
test("all Enterprise tiers lead with one checked Health Code row and show Upgrade for available offers", async () => {
	const monthlyFunds = { enterprise: "$250", enterpriseGrowth: "$650", enterpriseScale: "$1,600" }
	const taglines = {
		enterprise: "Carl reads your code.",
		enterpriseGrowth: "Carl reads more of your code.",
		enterpriseScale: "Carl reads all of your code.",
	} as const
	for (const plan of ["enterprise", "enterpriseGrowth", "enterpriseScale"] as const) {
		for (const isYearly of [false, true]) {
			// Render the web adapter just as a free account would see it with both offers.
			const planCardHtml = await renderWithRouter(
				<PlanCard
					plan={plan}
					isYearly={isYearly}
					isHighlighted={false}
					signedInPlan="free"
					subscribedInterval={null}
					onCheckout={() => {}}
					onOwnKeyCheckout={() => {}}
				/>,
			)
			const planFeatureRows = planCardHtml.match(/<li[\s\S]*?<\/li>/g) ?? []
			expect(planCardHtml).toContain(taglines[plan])
			expect(planCardHtml).toMatch(/href="\/trust"[^>]*>Trust<\/a>/)
			expect(planCardHtml).toMatch(
				/<strong class="font-bold text-foreground">\$[\d,]+<\/strong> (monthly|yearly) with your own model key/,
			)
			expect(planCardHtml.match(/Health Code Inspections/g)).toHaveLength(1)
			expect(planFeatureRows[0]).toContain("lucide-check")
			expect(planFeatureRows[0]).toContain("Health Code Inspections")
			expect(planFeatureRows[1]).toContain("lucide-check")
			expect(planFeatureRows[1]).toContain(
				`<strong class="font-bold">${monthlyFunds[plan]} coffee fund a month</strong>`,
			)
			expect(planCardHtml.match(/coffee fund a month/g)).toHaveLength(1)
			expect(planCardHtml).toContain("Upgrade")
			expect(planCardHtml).toMatch(/Use my own model key<\/button><p [^>]*><strong/)
			expect(planCardHtml.match(/with your own model key/g)).toHaveLength(1)
		}
	}
})

// Support appears once beneath the entire group.
test("the Enterprise card shows the inspection features and both prices", async () => {
	const planCardHtml = await renderWithRouter(
		<PlanCard plan="enterprise" isYearly={false} isHighlighted={false} signedInPlan={null} subscribedInterval={null} />,
	)
	expect(planCardHtml).toContain("Enterprise</h2>")
	expect(planCardHtml).toContain("Carl reads your code.")
	expect(planCardHtml).toContain("$299")
	expect(planCardHtml).toContain("$149")
	expect(planCardHtml.indexOf("$149")).toBeLessThan(planCardHtml.indexOf("Health Code Inspections"))
	expect(planCardHtml).not.toContain("Use my own model key")
	expect(planCardHtml).toContain("Health Code Inspections")
	expect(planCardHtml).not.toContain("Even more repos?")
	expect(planCardHtml).not.toContain("Send AI chats to Carl")
	expect(planCardHtml).not.toContain("image regenerations")
})

test("Trust stays available to visitors and to subscribers on a read-only plan card", async () => {
	for (const signedInPlan of [null, "plus"] as const) {
		// A read-only card omits checkout without hiding the link to Trust.
		const planCardHtml = await renderWithRouter(
			<PlanCard
				plan="enterprise"
				isYearly={false}
				isHighlighted={false}
				signedInPlan={signedInPlan}
				subscribedInterval={null}
			/>,
		)
		expect(planCardHtml).toMatch(/href="\/trust"[^>]*>Trust<\/a>/)
		expect(planCardHtml.includes("Get started")).toBe(signedInPlan === null)
	}
})
