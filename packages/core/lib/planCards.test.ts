// plan identity: which plan the user is on, which badge displays on the plans page cards, and each card's lines
import { describe, expect, it } from "bun:test"
import type { Plan } from "@carlnotes/contracts/plans"
import { isUsersPlan, toPlanBadge, toPlanCardLines } from "./planCards"

describe("isUsersPlan", () => {
	it("matches the user's plan at the interval they bill on", () => {
		expect(isUsersPlan("premium", "premium", "yearly", "yearly")).toBe(true)
		expect(isUsersPlan("premium", "premium", "monthly", "monthly")).toBe(true)
	})

	it("does not match the same plan at the other interval", () => {
		expect(isUsersPlan("premium", "premium", "monthly", "yearly")).toBe(false)
		expect(isUsersPlan("premium", "premium", "yearly", "monthly")).toBe(false)
	})

	it("matches free at either interval, since free bills on no frequency", () => {
		expect(isUsersPlan("free", "free", "monthly", null)).toBe(true)
		expect(isUsersPlan("free", "free", "yearly", null)).toBe(true)
	})

	it("does not match another plan, or any plan for a visitor", () => {
		expect(isUsersPlan("plus", "premium", "monthly", "monthly")).toBe(false)
		expect(isUsersPlan("plus", null, "monthly", null)).toBe(false)
	})
})

describe("toPlanBadge", () => {
	it("badges the user's own subscription", () => {
		expect(toPlanBadge(true, "premium", true)).toBe("Current plan")
	})

	it("recommends only to a visitor, and only on the highlighted card", () => {
		expect(toPlanBadge(false, null, true)).toBe("Recommended")
		expect(toPlanBadge(false, null, false)).toBeNull()
	})

	it("leaves a signed-in user's other cards unbadged, highlighted or not", () => {
		expect(toPlanBadge(false, "premium", true)).toBeNull()
		expect(toPlanBadge(false, "free", false)).toBeNull()
	})
})

// the monthly fund and brew estimate follow the topic limit on each brew plan
describe("toPlanCardLines", () => {
	it("shows the coffee fund second on Free, Plus and Premium", () => {
		const toLabels = (plan: Plan, isYearly: boolean): string[] =>
			toPlanCardLines({ plan, isYearly }).map(({ label }) => label)
		expect(toLabels("free", false)).toEqual([
			"1 topic",
			"$2 coffee fund a month",
			"About 20 Brews a month",
			"Send AI chats to Carl to read for your topics",
			"1 daily Brew",
			"5 craft Brews a day",
			"Short podcast for latest brew only",
			"2 image regenerations a month",
			"3 hot takes per podcast episode",
		])
		expect(toLabels("plus", true)).toEqual([
			"10 topics",
			"$15 coffee fund a month",
			"About 150 Brews a month",
			"Send AI chats to Carl to read for your topics",
			"Send emails to Carl to read for your topics",
			"4 daily Brews",
			"20 craft Brews a day",
			"Full podcasts for every brew",
			"15 image regenerations a month",
			"5 hot takes per podcast episode",
		])
		expect(toLabels("premium", false)).toEqual([
			"25 topics",
			"$35 coffee fund a month",
			"About 350 Brews a month",
			"Send AI chats to Carl to read for your topics",
			"Send emails to Carl to read for your topics",
			"6 daily Brews",
			"30 craft Brews a day",
			"Full podcasts for every brew",
			"30 image regenerations a month",
			"5 hot takes per podcast episode",
		])

		// a yearly card raises the daily lines it lifts
		const raisedLabels = toPlanCardLines({ plan: "premium", isYearly: true })
			.filter(({ isRaised }) => isRaised)
			.map(({ label }) => label)
		expect(raisedLabels).toEqual(["7 daily Brews", "40 craft Brews a day"])
	})

	it("shows monthly or weekly for every kind on Growth, and On push as well on Scale", () => {
		for (const plan of ["enterpriseGrowth", "enterpriseScale"] as const) {
			const lines = toPlanCardLines({ plan, isYearly: false })
			const frequencyLabel = plan === "enterpriseGrowth" ? "Monthly or weekly" : "Monthly, weekly or on push"
			expect(lines.slice(3, 7).map(({ label }) => label)).toEqual([
				`${frequencyLabel} performance inspections`,
				`${frequencyLabel} security inspections`,
				`${frequencyLabel} tech stack inspections`,
				`${frequencyLabel} code quality inspections`,
			])
		}
	})

	it("keeps (soon) on every Enterprise Security line while its flag is off and drops it once the flag is on", () => {
		// each Enterprise plan's Security line at both billing intervals
		const securityLines = {
			enterprise: "Monthly security inspections",
			enterpriseGrowth: "Monthly or weekly security inspections",
			enterpriseScale: "Monthly, weekly or on push security inspections",
		} as const
		for (const [plan, securityLine] of Object.entries(securityLines) as [Plan, string][]) {
			for (const isYearly of [false, true]) {
				// the flag on by default and when passed, then off
				const toLabels = (isSecurityEnabled?: boolean): string[] =>
					toPlanCardLines({ plan, isYearly, isSecurityEnabled }).map(({ label }) => label)
				expect(toLabels()[4]).toBe(securityLine)
				expect(toLabels(true)[4]).toBe(securityLine)
				expect(toLabels(false)[4]).toBe(`${securityLine} (soon)`)

				// no other line carries the suffix either way
				for (const isSecurityEnabled of [false, true]) {
					const otherLabels = toLabels(isSecurityEnabled).filter((_, labelIndex) => labelIndex !== 4)
					expect(otherLabels.filter((planCardLabel) => planCardLabel.includes("(soon)"))).toEqual([])
				}
			}
		}
	})

	it("shows the monthly coffee fund directly below Health Code at both billing intervals", () => {
		for (const isYearly of [false, true]) {
			expect(toPlanCardLines({ plan: "enterprise", isYearly })).toEqual([
				{ label: "Health Code Inspections" },
				{ label: "$250 coffee fund a month", isBold: true },
				{ label: "1 repo, public or private" },
				{ label: "Monthly performance inspections" },
				{ label: "Monthly security inspections" },
				{ label: "Monthly or weekly tech stack inspections" },
				{ label: "Monthly code quality inspections" },
				{ label: "Carl learns your codebase over time" },
				{ label: "Use your own Anthropic, OpenAI, Bedrock or Vertex key" },
			])
		}
	})
})
