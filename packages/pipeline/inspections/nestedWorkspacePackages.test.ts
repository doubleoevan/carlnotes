// the packages that a nested file takes from the package.json of a workspace above it
import { expect, test } from "bun:test"
import { groupPackageChanges } from "./groupPackageChanges"
import { listUnreadNpmFiles, skillMetadataPaths } from "./inspectionSkillMetadata"
import { AWS_FOLDER, CLOUDFLARE_FOLDER, toServerDeploymentFiles } from "./nestedWorkspaceTestFixtures"
import { packageChangeCandidates } from "./packageChangeCandidates"
import { source } from "./packageChangeTestFixtures"
import { type PackageDependency, readDependencies } from "./packageDependencies"
import { findRootManifestPaths } from "./packageManifestPaths"
import { selectPackageMetadata } from "./pinnedPackageChangeRead"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { readTestDependencies, readTestSource, runTestQualityChecks } from "./sourceReadTestFixtures"
import { verifyPackageChanges } from "./verifyPackageChanges"

// returns each package's workspace and version with the files that call the package
function toPackageUses(snapshotFiles: Map<string, string>): Record<string, [string, string, string[]]> {
	const { dependencies } = readTestDependencies(snapshotFiles)
	return Object.fromEntries(
		dependencies.map(({ packageName, workspace, installedPackageVersion, packageCallSites }) => [
			packageName,
			[workspace, installedPackageVersion, packageCallSites.map(({ filePath }) => filePath)],
		]),
	)
}

function toTreeEntries(snapshotFiles: Map<string, string>): RepositoryTreeEntry[] {
	return [...snapshotFiles].map(([path, fileText]) => ({ path, size: fileText.length }))
}

test("a nested file calls the parent's package at the version of the parent's lockfile", () => {
	// expect no call from the AWS file's type import of hono. the infrastructure folder has its own lockfile
	expect(toPackageUses(toServerDeploymentFiles())).toEqual({
		hono: ["server", "5.0.5", ["server/app.ts", `${CLOUDFLARE_FOLDER}/index.ts`]],
		"@hono/aws-lambda": ["server", "1.0.3", [`${AWS_FOLDER}/index.ts`]],
		"@hono/netlify": ["server", "1.0.2", ["server/deployments/netlify/functions/index.ts"]],
		"@aws-sdk/client-secrets-manager": [AWS_FOLDER, "3.1197.0", [`${AWS_FOLDER}/index.ts`]],
		"unused-helper": ["server", "2.1.0", []],
	})
})

test("a nested file's own declaration takes its calls from the parent's package", () => {
	// install an older release of hono in one deployment
	const snapshotFiles = toServerDeploymentFiles()
	const serverLockfile = JSON.parse(snapshotFiles.get("server/package-lock.json") ?? "")
	serverLockfile.packages["deployments/cloudflare/node_modules/hono"] = { version: "4.13.16" }
	snapshotFiles.set("server/package-lock.json", JSON.stringify(serverLockfile))
	snapshotFiles.set(`${CLOUDFLARE_FOLDER}/package.json`, JSON.stringify({ dependencies: { hono: "^4.13.0" } }))

	// expect separate calls for each of the two releases
	const honoDependencies = readTestDependencies(snapshotFiles).dependencies.filter(
		({ packageName }) => packageName === "hono",
	)
	expect(
		honoDependencies.map(({ workspace, installedPackageVersion, packageCallSites }) => [
			workspace,
			installedPackageVersion,
			packageCallSites.map(({ filePath }) => filePath),
		]),
	).toEqual([
		["server", "5.0.5", ["server/app.ts"]],
		[CLOUDFLARE_FOLDER, "4.13.16", [`${CLOUDFLARE_FOLDER}/index.ts`]],
	])
})

test("the runtime beside the parent's lockfile counts before the one of the repository", () => {
	// the root pins an older Node that the server's package.json refuses
	const files = toServerDeploymentFiles()
	const serverManifest = JSON.parse(files.get("server/package.json") ?? "")
	files.set("server/package.json", JSON.stringify({ ...serverManifest, engines: { node: ">=22" } }))
	files.set(".nvmrc", "20")
	files.set("server/.nvmrc", "22")

	// the version of the server's own file counts for its deployment
	const readNodeVersions = (): (string | null)[] =>
		readTestDependencies(files)
			.dependencies.filter(({ workspace }) => workspace === AWS_FOLDER)
			.map(({ node }) => node)
	expect(readNodeVersions()).toEqual(["22.0.0"])

	// without the closer one the two can't be met together
	files.delete("server/.nvmrc")
	expect(readNodeVersions()).toEqual([null])
})

test("a nested script that can't be read leaves only the packages that it can import incomplete", () => {
	// add a package.json at the root. the server's lockfile ends every search from the server's files
	const snapshotFiles = toServerDeploymentFiles()
	snapshotFiles.set("package.json", JSON.stringify({ engines: { node: "24.x" }, dependencies: { pages: "1.0.0" } }))
	const listIncompletePackages = (unreadPath: string): string[] =>
		readDependencies(snapshotFiles, { ...readTestSource(snapshotFiles, "upgrades"), unreadPaths: [unreadPath] })
			.dependencies.filter(({ isPackageCallCoverageIncomplete }) => isPackageCallCoverageIncomplete)
			.map(({ packageName }) => packageName)
			.toSorted()
	expect(listIncompletePackages(`${AWS_FOLDER}/broken.ts`)).toEqual([
		"@aws-sdk/client-secrets-manager",
		"@hono/aws-lambda",
		"@hono/netlify",
		"hono",
		"unused-helper",
	])
	expect(listIncompletePackages("server/broken.ts")).not.toContain("@aws-sdk/client-secrets-manager")
	expect(listIncompletePackages("broken.ts")).toEqual(["pages"])
})

test("a finding stays at the nested file and names the workspace that declares the package", () => {
	const snapshotFiles = toServerDeploymentFiles()
	const { dependencies } = readTestDependencies(snapshotFiles)
	const lambdaDependency = dependencies.find(({ packageName }) => packageName === "@hono/aws-lambda")

	// add a newer release that changes the function that the AWS file calls
	const packageChanges = packageChangeCandidates(lambdaDependency as PackageDependency, {
		...source,
		latestStablePackageVersion: "1.2.0",
		packageMetadataByVersion: { "1.0.3": {}, "1.2.0": { engines: { node: ">=22" } } },
		changes: [{ version: "1.2.0", text: "Add streaming to handle", url: "https://github.com/honojs/releases" }],
	})
	const orderedPackageChanges = groupPackageChanges({ packageChanges, dependencies, snapshotFiles })
	expect(orderedPackageChanges).toMatchObject([
		{ packageName: "@hono/aws-lambda", installedPackageVersion: "1.0.3", declaringWorkspacePaths: ["server"] },
	])
	expect(
		verifyPackageChanges({ orderedPackageChanges, dependencies, snapshotFiles, packageManifests: [] })
			.inspectionFindings,
	).toMatchObject([{ filePath: `${AWS_FOLDER}/index.ts`, focusLine: 7 }])
})

test("a read of a picked folder includes each package.json above the folder and the shared lockfile", () => {
	// pick one deployment. the infrastructure folder inside the deployment is a separate project
	const snapshotFiles = toServerDeploymentFiles()
	const treeEntries = toTreeEntries(snapshotFiles)
	const pickedFilePaths = [`${AWS_FOLDER}/index.ts`, `${AWS_FOLDER}/package.json`]
	const pickedFiles = new Map(
		pickedFilePaths.map((pickedFilePath) => [pickedFilePath, snapshotFiles.get(pickedFilePath) ?? ""]),
	)
	const inheritedManifestPaths = findRootManifestPaths(pickedFilePaths, treeEntries).filter(
		(manifestPath) => !pickedFiles.has(manifestPath),
	)
	const { paths: metadataPaths } = selectPackageMetadata(treeEntries, pickedFiles, inheritedManifestPaths)
	expect(metadataPaths).toEqual(["server/package.json", "server/package-lock.json"])
	expect(skillMetadataPaths(treeEntries, pickedFilePaths)).toEqual(metadataPaths)

	// expect the picked file to have the same packages and versions as in a read of the whole repository
	for (const metadataPath of metadataPaths) {
		pickedFiles.set(metadataPath, snapshotFiles.get(metadataPath) ?? "")
	}
	expect(toPackageUses(pickedFiles)).toMatchObject({
		hono: ["server", "5.0.5", []],
		"@hono/aws-lambda": ["server", "1.0.3", [`${AWS_FOLDER}/index.ts`]],
		"@aws-sdk/client-secrets-manager": [AWS_FOLDER, "3.1197.0", [`${AWS_FOLDER}/index.ts`]],
	})

	// expect only the root package.json from above a picked project with its own lockfile
	const stackFilePath = `${AWS_FOLDER}/infrastructure/stack.ts`
	const rootManifestEntry = { path: "package.json", size: 2 }
	expect(findRootManifestPaths([stackFilePath], [...treeEntries, rootManifestEntry])).toEqual([
		"package.json",
		`${AWS_FOLDER}/infrastructure/package.json`,
	])
})

test("a lockfile that is too large to read still ends the search", () => {
	// make the infrastructure's lockfile larger than the size limit for the files of a Skill review
	const snapshotFiles = toServerDeploymentFiles()
	const lockfilePath = `${AWS_FOLDER}/infrastructure/package-lock.json`
	const treeEntries = toTreeEntries(snapshotFiles).map((treeEntry) => ({
		...treeEntry,
		size: treeEntry.path === lockfilePath ? 900_000 : treeEntry.size,
	}))
	const scriptPaths = [...snapshotFiles.keys()].filter((filePath) => filePath.endsWith(".ts"))
	const readFilePaths = [...scriptPaths, ...skillMetadataPaths(treeEntries, scriptPaths)]
	expect(readFilePaths).not.toContain(lockfilePath)
	expect(listUnreadNpmFiles(treeEntries, readFilePaths)).toEqual([lockfilePath])

	// an empty text for the lockfile keeps the infrastructure's import away from the server's package
	expect(toPackageUses(snapshotFiles.set(lockfilePath, "")).hono?.[2]).not.toContain(
		`${AWS_FOLDER}/infrastructure/stack.ts`,
	)
	snapshotFiles.delete(lockfilePath)
	expect(toPackageUses(snapshotFiles).hono?.[2]).toContain(`${AWS_FOLDER}/infrastructure/stack.ts`)
})

test("Cleanup counts a nested import as use of the parent's package, even an import of a type alone", async () => {
	// remove the imports of the server and of the Cloudflare deployment
	const snapshotFiles = toServerDeploymentFiles()
	snapshotFiles.set("server/app.ts", "export const app = {}")
	snapshotFiles.set(`${CLOUDFLARE_FOLDER}/index.ts`, "export default {}")
	const listUnusedPackages = async (): Promise<string[]> => {
		const qualityLeads = await runTestQualityChecks(snapshotFiles)
		return qualityLeads.flatMap((qualityLead) =>
			qualityLead.checkName === "declaredDependency" ? qualityLead.checkObservation : [],
		)
	}
	expect(await listUnusedPackages()).toEqual(["unused-helper", "server", "server", "aws-cdk-lib"])

	// remove the AWS file's imports, so nothing imports its two packages and hono
	snapshotFiles.set(`${AWS_FOLDER}/index.ts`, "export const handler = {}")
	expect((await listUnusedPackages()).toSorted()).toEqual([
		"@aws-sdk/client-secrets-manager",
		"@hono/aws-lambda",
		"aws-cdk-lib",
		"hono",
		"server",
		"server",
		"unused-helper",
	])
})
