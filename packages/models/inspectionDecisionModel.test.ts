import { expect, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionCallContext } from "./inspectionCallContext"
import { canDecideFinding, isUnexpectedDecisionModel, withFindingDecision } from "./inspectionDecisionModel"
import { toInspectionModelAliases } from "./inspectionModelAliases"
import { currentInspectionModel, withInspectionCalls } from "./inspectionModelCalls"
import { retryAlternateInspectionRoute } from "./inspectionModelRouting"

test("route every veto to Fable or Security Opus without changing discovery, payer or sibling calls", async () => {
	for (const inspectionKind of ["performance", "quality", "security", "upgrades"] as const) {
		const expectedInspectionModel = inspectionKind === "security" ? "anthropicStandard" : "anthropicPremium"
		const originalInspectionModel = inspectionKind === "security" ? "anthropicStandard" : "openaiStandard"
		await withInspectionCalls(
			"test",
			"finder",
			async () => {
				await Promise.all(
					(["guidance", "recheck"] as const).map((role) =>
						withFindingDecision(inspectionKind, role, async () => {
							expect(currentInspectionModel()).toBe(expectedInspectionModel)
							expect(toInspectionModelAliases(inspectionKind).inspection).toBe(
								toInspectionModelAliases(inspectionKind, expectedInspectionModel).inspection,
							)
							// Reject a free model-tier fallback even when discovery could have used it.
							const refusal = Object.assign(new Error("denied"), { freeRejection: true })
							let hasRetried = false
							await expect(
								retryAlternateInspectionRoute(refusal, "inspection", "primary", async () => {
									hasRetried = true
									return new Response()
								}),
							).rejects.toBe(refusal)
							expect(hasRetried).toBeFalse()
						}),
					),
				)
				expect(currentInspectionModel()).toBe(originalInspectionModel)
			},
			async () => {},
			{ inspectionKind, inspectionModel: originalInspectionModel },
		)
	}
})

test("refuse a misrouted receipt without treating the configured alias as proof", async () => {
	expect(canDecideFinding("quality", "anthropic/claude-fable-5-2")).toBeTrue()
	expect(canDecideFinding("security", "anthropic/claude-fable-5-2")).toBeFalse()
	expect(canDecideFinding("performance", undefined)).toBeFalse()
	await withInspectionCalls(
		"test",
		"finder",
		() =>
			withFindingDecision("performance", "guidance", async () => {
				const scope = inspectionCallContext.getStore()
				if (!scope) {
					throw Error("missing receipt context")
				}
				// Check the actual response after the request was admitted.
				scope.completed = { modelId: "claude-opus-5-6" } as InspectionModelAttempt
				expect(isUnexpectedDecisionModel()).toBeTrue()
				scope.completed.modelId = "claude-fable-5-2"
				expect(isUnexpectedDecisionModel()).toBeFalse()
			}),
		async () => {},
		{ inspectionKind: "performance", inspectionModel: "openaiStandard" },
	)
})

test("keep every qualified platform judgment on Opus", async () => {
	for (const inspectionKind of ["performance", "quality", "security", "upgrades"] as const) {
		await withInspectionCalls(
			"qualified",
			"finder",
			async () => {
				// Confirm all roles independently of the fixture-only analyzer override.
				for (const role of ["analysis", "guidance", "recheck"] as const) {
					await withFindingDecision(inspectionKind, role, async () => {
						expect(currentInspectionModel()).toBe("anthropicStandard")
						expect(canDecideFinding(inspectionKind, "claude-opus-5-6")).toBeTrue()
						expect(canDecideFinding(inspectionKind, "claude-fable-5-2")).toBeFalse()
					})
				}
			},
			async () => {},
			{ inspectionKind, inspectionModel: "anthropicStandard" },
		)
	}
})

test("keep an unqualified recovery response out of the shared verdicts", async () => {
	await withInspectionCalls(
		"verdict",
		"analysis",
		async () => {
			const scope = inspectionCallContext.getStore()
			if (!scope) {
				throw Error("Missing call context")
			}
			// Preserve ordinary Opus recovery separately from the shared analyzer.
			scope.completed = { modelId: "claude-opus-5-5" } as InspectionModelAttempt
			expect(isUnexpectedDecisionModel()).toBeTrue()
			scope.completed.modelId = "claude-opus-5-6"
			expect(isUnexpectedDecisionModel()).toBeFalse()
		},
		async () => {},
		{ inspectionKind: "security", inspectionModel: "anthropicStandard" },
	)
})

test("accept only authorized Opus releases for an Opus decision", async () => {
	await withInspectionCalls(
		"recovery",
		"finder",
		async () => {
			expect(canDecideFinding("performance", "anthropic/claude-opus-5-5")).toBe(true)
			expect(canDecideFinding("performance", "claude-fable-5-2")).toBe(false)
			expect(canDecideFinding("security", "claude-haiku-5-5")).toBe(false)
		},
		async () => {},
		{ inspectionKind: "performance", inspectionModel: "anthropicStandard", fixtureAnalyzer: "anthropicStandard" },
	)
})

test("let a platform-independent reader judge its own ordinary leads without granting Security", async () => {
	await withInspectionCalls(
		"customer",
		"finder",
		async () => {
			const scope = inspectionCallContext.getStore()
			if (!scope) {
				throw Error("Missing caller")
			}
			scope.inspectionPayer = "customer"
			// Preserve the customer's model on analysis only.
			await withFindingDecision("performance", "analysis", async () => {
				expect(inspectionCallContext.getStore()?.inspectionModel).toBe("openaiStandard")
				expect(isUnexpectedDecisionModel()).toBe(false)
			})
			expect(canDecideFinding("security", "gpt-6.2-sol")).toBe(false)
		},
		async () => {},
		{ inspectionKind: "performance", inspectionModel: "openaiStandard" },
	)
})
