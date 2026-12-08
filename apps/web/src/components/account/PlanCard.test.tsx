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
			const html = await renderWithRouter(
				<PlanCard
					plan={plan}
					isYearly={isYearly}
					isHighlighted={false}
					signedInPlan={null}
					subscribedInterval={null}
				/>,
			)
			const rows = [...html.matchAll(/<li[\s\S]*?<\/li>/g)].map(([row]) => row)
			const aiRow = rows.find((row) => row.includes("Send AI chats to Carl to read for your topics"))
			const emailRow = rows.find((row) => row.includes("Send emails to Carl to read for your topics"))
			expect(rows[1]).toContain("lucide-check")
			expect(rows[1]).toContain(`<strong class="font-bold">${monthlyFunds[plan]} coffee fund a month</strong>`)
			expect(html.match(/coffee fund a month/g)).toHaveLength(1)
			expect(aiRow).toContain("lucide-check")
			if (plan === "free") {
				expect(emailRow).toBeUndefined()
			} else {
				expect(emailRow).toContain("lucide-check")
			}
			expect(rows.join(" ").replace(/<[^>]*>/g, "")).not.toMatch(/200|send ceiling|daily send limit/i)
			expect(html).toContain("Get started")
		}
	}
})

// the free card reads its monthly budget and its scan estimate from the plans catalog, with no repository line
test("the free card shows a $2 monthly budget, about 20 scans a month, and no repository line", async () => {
	const html = await renderWithRouter(
		<PlanCard plan="free" isYearly={false} isHighlighted={false} signedInPlan={null} subscribedInterval={null} />,
	)
	expect(html).toContain("$2 coffee fund a month")
	expect(html).toContain("About 20 Brews a month")
	expect(html).not.toContain("Health Code Inspections")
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
			const html = await renderWithRouter(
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
			const rows = html.match(/<li[\s\S]*?<\/li>/g) ?? []
			expect(html).toContain(taglines[plan])
			expect(html).toMatch(
				/<strong class="font-bold text-foreground">\$[\d,]+<\/strong> (monthly|yearly) with your own model key/,
			)
			expect(html.match(/Health Code Inspections/g)).toHaveLength(1)
			expect(rows[0]).toContain("lucide-check")
			expect(rows[0]).toContain("Health Code Inspections")
			expect(rows[1]).toContain("lucide-check")
			expect(rows[1]).toContain(`<strong class="font-bold">${monthlyFunds[plan]} coffee fund a month</strong>`)
			expect(html.match(/coffee fund a month/g)).toHaveLength(1)
			expect(html).toContain("Upgrade")
			expect(html).toMatch(/Use my own model key<\/button><p [^>]*><strong/)
			expect(html.match(/with your own model key/g)).toHaveLength(1)
		}
	}
})

// Support appears once beneath the entire group.
test("the Enterprise card shows the inspection features and both prices", async () => {
	const html = await renderWithRouter(
		<PlanCard plan="enterprise" isYearly={false} isHighlighted={false} signedInPlan={null} subscribedInterval={null} />,
	)
	expect(html).toContain("Enterprise</h2>")
	expect(html).toContain("Carl reads your code.")
	expect(html).toContain("$299")
	expect(html).toContain("$149")
	expect(html.indexOf("$149")).toBeLessThan(html.indexOf("Health Code Inspections"))
	expect(html).not.toContain("Use my own model key")
	expect(html).toContain("Health Code Inspections")
	expect(html).not.toContain("Even more repos?")
	expect(html).not.toContain("Send AI chats to Carl")
	expect(html).not.toContain("image regenerations")
})
