// Read or verify one release suite against the same frozen inputs.
import type { InspectionModel } from "@carlnotes/contracts/enums"
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { evaluateFixture, fixtureLabelsDigest } from "./evaluateInspectionFixture"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { loadNamedFixture } from "./inspectionFixtures"
import type { ReleaseSuite, ReleaseSuiteResult } from "./releasePlans"
import { runTechStackEval } from "./techStackEval"
import { readStackFixture, TECH_STACK_FIXTURES, type TechStackFixtureName } from "./techStackFixtures"

// Reject stale or misplaced reports before treating a checkpoint as complete.
function checkRevision(
	suite: ReleaseSuite,
	saved: ReleaseSuiteResult | undefined,
	revision: string,
	pair?: Awaited<ReturnType<typeof fixtureReadPlan>>,
	labelsDigest?: string,
): void {
	if (!saved) {
		return
	}
	const expectedStack = suite.fixtureName.startsWith("tech-stack")
	const sameRevision = expectedStack
		? "digest" in saved && saved.digest === revision
		: "commitSha" in saved && saved.commitSha === revision && saved.labelsDigest === labelsDigest
	// Check both ends of an incremental read independently.
	if (
		!sameRevision ||
		saved.fixtureName !== suite.fixtureName ||
		saved.readMode !== suite.mode ||
		saved.previousDigest !== pair?.previous.map.digest ||
		saved.targetDigest !== pair?.target
	) {
		// Refuse to grade a different fixture under this key.
		throw new Error(`Saved result has a different fixture revision or read mode for ${suite.key}`)
	}
}

export async function runSuite(
	suite: ReleaseSuite,
	planOnly: boolean,
	requestedInspectionModel?: InspectionModel,
	saved?: ReleaseSuiteResult,
): Promise<ReleaseSuiteResult | undefined> {
	const { fixtureName, mode } = suite
	if (fixtureName.startsWith("tech-stack")) {
		if (planOnly) {
			// Read and verify the immutable Tech Stack fixture.
			const name = fixtureName as TechStackFixtureName
			const fixture = await readStackFixture(name)
			const pair =
				mode === "incremental"
					? await fixtureReadPlan(
							fixtureName,
							new Map(Object.entries(fixture.files)),
							"upgrades",
							requestedInspectionModel,
						)
					: undefined
			// Check the saved digest against the fixture just validated.
			checkRevision(suite, saved, TECH_STACK_FIXTURES[name].digest, pair)
			return
		}
		return (await runTechStackEval(requestedInspectionModel, mode, fixtureName as TechStackFixtureName)).report
	}
	// Use the same predecessor for the rehearsal and the paid attempt.
	const fixture = await loadNamedFixture(fixtureName)
	const inspectionKind = fixture.labels.inspectionKind ?? "performance"
	const inspectionModel = inspectionKind === "security" ? SECURITY_INSPECTION_MODEL : requestedInspectionModel
	const pair =
		mode === "incremental"
			? await fixtureReadPlan(fixtureName, fixture.snapshotFiles, inspectionKind, inspectionModel)
			: undefined
	// Stop before model dispatch in a rehearsal.
	if (planOnly) {
		checkRevision(suite, saved, fixture.commitSha, pair, fixtureLabelsDigest(fixture.labels))
		return
	}
	return evaluateFixture({ fixtureName, fixture, inspectionKind, inspectionModel, pair })
}
