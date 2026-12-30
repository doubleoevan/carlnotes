import { createHash } from "node:crypto"
import type { PackageReleaseEvidence } from "@carlnotes/pipeline/inspections/packageReleaseEvidence"

export type TechStackFixture = {
	files: Record<string, string>
	// the files beside the manifests that an Inspection reads outside the snapshot
	metadata?: Record<string, string>
	sources: Record<
		string,
		Omit<
			PackageReleaseEvidence,
			"latestStablePackageVersion" | "packageMetadataByVersion" | "publishedAtByPackageVersion" | "measurement"
		> & {
			// the frozen evidence's own field names
			latest: string
			versions: PackageReleaseEvidence["packageMetadataByVersion"]
			dates: Record<string, string>
			alternative?: string
			measurement?: { before: number; after: number; metric: string }
		}
	>
	// the planted and clean paths, and each planted path's expected action and fix lines
	planted: string[]
	clean: string[]
	expected: Record<string, string[]>
}

// the expected fix of a fixture whose expected lines are the whole Fix Prompt
const joinFixLines = (fixLines: string[]): string => fixLines.join("\n")

// the frozen fixtures by name, with each fixture's digest, its found-path bar and the most findings that it allows on
// a path with no label
export const TECH_STACK_FIXTURES = {
	"tech-stack-python": {
		digest: "cd1dcde99440357ba85f57155dbedfd99ffbd0a6b311a4d128d003239b47766e",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-rust": {
		digest: "44ab97d9e34a9475e7e48c930463b794b2bf3e439c9b840aa702196b57f795c6",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-jvm": {
		digest: "71b07aa996b4a87e593c6e0120d04e6dd131807f563c85b1e343a6eca76b6534",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-php": {
		digest: "e0b9e53e4f8d78a545f8c76c5fdd63539ac70b9e5c8c90bd0d9215eff68b4580",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-dotnet": {
		digest: "0e9c9d13d8ac98b61361b8ebd8261827fa80c467d3da730d9e525d6df036b3b2",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-swift": {
		digest: "3cb78e31c9b89738a5abf0682de491890a301f261760f5b20975e2425da2dfcd",
		minimumFoundCount: 3,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack-ruby": {
		digest: "c84c8aa08adf25560287d21210bc4afdd0448fe63b9cd68e575c714dd774910d",
		minimumFoundCount: 2,
		maximumExtraCount: 0,
		toExpectedFix: joinFixLines,
	},
	"tech-stack": {
		digest: "08725a53a0e3dcc3d13989c3724c99c6f80899313f1b41c7eac00f79deaefda7",
		minimumFoundCount: 9,
		maximumExtraCount: 2,
		toExpectedFix: (lines: string[], filePath: string): string =>
			[
				...lines,
				"Refresh the lockfile with npm. npm run test.",
				filePath === "src/page-kit.ts" ? "src/page-kit.ts:2, src/views/Preview.vue:5" : filePath.concat(":2"),
			].join("\n"),
	},
	"tech-stack-go": {
		digest: "5df14f3bc481bb4f8b88681ae41f285a756efba61d9a069827023ce49e3349cb",
		minimumFoundCount: 7,
		maximumExtraCount: 2,
		toExpectedFix: joinFixLines,
	},
}
export type TechStackFixtureName = keyof typeof TECH_STACK_FIXTURES

// Check the immutable fixture against its reviewed digest.
export async function readStackFixture(fixtureName: TechStackFixtureName): Promise<TechStackFixture> {
	const { digest } = TECH_STACK_FIXTURES[fixtureName]
	const fixtureJsonText = await Bun.file(new URL(`./${fixtureName}.json`, import.meta.url)).text()

	// Reject a changed repository or label before making a model call.
	if (
		createHash("sha256")
			.update(`${JSON.stringify(JSON.parse(fixtureJsonText), null, 2)}\n`)
			.digest("hex") !== digest
	) {
		throw new Error("Tech Stack fixture changed")
	}

	const fixture: TechStackFixture = JSON.parse(fixtureJsonText)

	return fixture
}
