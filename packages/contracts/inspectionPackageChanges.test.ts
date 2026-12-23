import { expect, test } from "bun:test"
import { inspectionPackageChange } from "./inspectionPackageChanges"

// a change that an Inspection stored with no ecosystem
const storedPackageChange = {
	packageName: "pages",
	installedPackageVersion: "1.0.0",
	latestStablePackageVersion: "1.2.0",
	packageVersionPublishedAt: "2026-05-01",
	declaringWorkspacePaths: ["."],
	packageCallSites: [],
	packageChangeKinds: ["New features"],
	packageChangeReason: "pages 1.2.0 adds iteration.",
	packageChangeSummary: "Add iteration to page",
	packageEvidenceUrl: "https://github.com/example/pages/releases/tag/v1.2.0",
	packageChangeImpactScore: 0,
	isPackageMigrationPlanRequired: false,
}

test("a stored change with no ecosystem still reads, and a Go or Cargo change names its own", () => {
	expect(inspectionPackageChange.parse(storedPackageChange).ecosystem).toBeUndefined()
	expect(inspectionPackageChange.parse({ ...storedPackageChange, ecosystem: "go" }).ecosystem).toBe("go")
	expect(inspectionPackageChange.parse({ ...storedPackageChange, ecosystem: "cargo" }).ecosystem).toBe("cargo")
	expect(inspectionPackageChange.safeParse({ ...storedPackageChange, ecosystem: "floppy" }).success).toBe(false)
})
