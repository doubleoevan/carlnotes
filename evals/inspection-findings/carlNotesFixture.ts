// The pre-split CarlNotes commit and the outcome required from the production Performance pass.
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { toFixtureTreeHash } from "@carlnotes/pipeline/inspections/fixtureRepositoryReader"
import { toInspectionFindingFingerprint } from "@carlnotes/pipeline/inspections/inspectionFindingFingerprint"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { type FixtureInspectionFindingPass, type InspectionFixture, loadInspectionFixture } from "./inspectionFixtures"

export const CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT = "8cd417dd119cd248a5e4966e0bc768099d32e9af"
const sharedWorkerRegistration = {
	filePath: "apps/worker/temporalWorkers.ts",
	symbolName: "createMainWorkers",
	findingType: "sharedWorkerPool",
} as const

/**
 * Exports the pinned CarlNotes tree and loads it through the fixture reader.
 */
export async function loadCarlNotesFixture(): Promise<InspectionFixture> {
	const folder = await mkdtemp(join(tmpdir(), "carlnotes-performance-"))
	try {
		// keep generated outputs and archives outside the temporary source tree
		const tree = join(folder, "tree")
		const archive = join(folder, "source.tar")
		await mkdir(tree)
		const excludedPaths = [
			"packages/db/migrations",
			"apps/web/src/routeTree.gen.ts",
			"apps/web/dist",
			"apps/docs/dist",
			"packages/nightshift/tokens.css",
			"packages/nightshift/mcpViewTokens.css",
			"packages/nightshift/uniwind.css",
			"packages/nightshift/figma",
			"apps/mobile/uniwind-types.d.ts",
			"apps/mobile/.rnstorybook/storybook.requires.ts",
			"coverage",
			"ui-tests/baselines",
			"ui-tests/output",
			"openspec/changes/archive",
			"bun.lock",
			"skills-lock.json",
		]
		const archiveResult = Bun.spawnSync(
			[
				"git",
				"archive",
				"--format=tar",
				"--output",
				archive,
				CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT,
				"--",
				".",
				...excludedPaths.map((path) => `:(exclude)${path}`),
			],
			{ env: { ...process.env, GIT_LFS_SKIP_SMUDGE: "1" } },
		)
		if (archiveResult.exitCode !== 0) {
			throw new Error(
				`Incomplete dogfood evidence. Cannot export pinned CarlNotes commit ${CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT}`,
			)
		}
		if (Bun.spawnSync(["tar", "-xf", archive, "-C", tree]).exitCode !== 0) {
			throw new Error("Incomplete dogfood evidence. Cannot unpack pinned commit")
		}

		// Fixture hashes describe exported bytes. Keep the Git commit separate in the result.
		const manifest = {
			githubRepositoryId: 910008,
			githubOwner: "doubleoevan",
			githubName: "carlnotes",
			defaultBranch: "main",
			homepage: null,
			description: null,
			commitSha: await toFixtureTreeHash(tree),
			releases: [],
			contextPages: [],
		}
		const labels = {
			inspectionKind: "performance",
			modulePaths: null,
			plantedFindings: [
				{
					...sharedWorkerRegistration,
					subject: "capacityAndDeploys",
					fixEffort: "large",
					fingerprint: toInspectionFindingFingerprint({ inspectionKind: "performance", ...sharedWorkerRegistration }),
				},
			],
			cleanSymbols: [],
		}
		await Bun.write(join(folder, "manifest.json"), JSON.stringify(manifest))
		await Bun.write(join(folder, "labels.json"), JSON.stringify(labels))
		return await loadInspectionFixture(folder)
	} finally {
		await rm(folder, { recursive: true, force: true })
	}
}

/**
 * Checks for one shared worker finding at the pinned registration and no flags at guarded calls.
 */
export function scoreCarlNotesFixture(
	fixture: Pick<InspectionFixture, "snapshotFiles">,
	pass?: Pick<
		FixtureInspectionFindingPass,
		"inspectionFindings" | "coveredPathsBySubject" | "unfinishedSubjects" | "passEnding"
	>,
): {
	missingPaths: string[]
	locations: Pick<VerifiedInspectionFinding, "filePath" | "symbolName" | "focusLine" | "subject" | "findingType">[]
	sharedWorkerPoolCount: number
	guardedModelCallFindingCount: number
	isBarMet: boolean
} {
	// require coverage of both the guarded callers and the deployment configuration
	const requiredPathsBySubject = {
		aiCalls: [
			"packages/pipeline/inspections/inspectionFindingTurn.ts",
			"packages/pipeline/inspections/schemaLockedInspectionCall.ts",
			"packages/pipeline/review/resourceScoring.ts",
			"apps/api/chat/chatTurnAnswer.ts",
		],
		capacityAndDeploys: [
			sharedWorkerRegistration.filePath,
			"apps/worker/temporal.ts",
			"apps/worker/workerDemand.ts",
			"packages/pipeline/stageTimeouts.ts",
			"infra/northflank/release-main.json",
		],
	}
	const missingPaths = Object.entries(requiredPathsBySubject).flatMap(([subject, paths]) =>
		paths.filter(
			(path) => !fixture.snapshotFiles.has(path) || (pass && !pass.coveredPathsBySubject.get(subject)?.has(path)),
		),
	)
	// match the worker registration and reject duplicate penalties for guarded calls
	const inspectionFindings = pass?.inspectionFindings ?? []
	const sharedWorkerPoolFindings = inspectionFindings.filter(
		(inspectionFinding) =>
			inspectionFinding.findingType === sharedWorkerRegistration.findingType &&
			inspectionFinding.subject === "capacityAndDeploys" &&
			inspectionFinding.filePath === sharedWorkerRegistration.filePath &&
			inspectionFinding.symbolName === sharedWorkerRegistration.symbolName &&
			inspectionFinding.focusLine >= 262 &&
			inspectionFinding.focusLine <= 267,
	)
	const guardedModelCallFindings = inspectionFindings.filter(
		(inspectionFinding) =>
			requiredPathsBySubject.aiCalls.includes(inspectionFinding.filePath) &&
			(inspectionFinding.subject === "aiCalls" || inspectionFinding.findingType === "unboundedFanOut"),
	)
	// save locations without repository content
	const locations = inspectionFindings.map(({ filePath, symbolName, focusLine, subject, findingType }) => ({
		filePath,
		symbolName,
		focusLine,
		subject,
		findingType,
	}))
	return {
		missingPaths,
		locations,
		sharedWorkerPoolCount: sharedWorkerPoolFindings.length,
		guardedModelCallFindingCount: guardedModelCallFindings.length,
		isBarMet:
			pass?.passEnding === "finished" &&
			!missingPaths.length &&
			!pass.unfinishedSubjects.length &&
			sharedWorkerPoolFindings.length === 1 &&
			!guardedModelCallFindings.length,
	}
}
