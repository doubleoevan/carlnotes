import { expect, test } from "bun:test"
import { AWS_FOLDER } from "./nestedWorkspaceTestFixtures"
import { createNpmPackageFinder, type NpmPackageFinder } from "./npmManifests"

// the package.json files of a repository with a server and the server's deployment
function toServerManifests(awsManifest: object, otherFiles: [string, string][] = []): Map<string, string> {
	return new Map([
		["package.json", JSON.stringify({ dependencies: { hono: "^4.0.0", zod: "^4.0.0" } })],
		["server/package.json", JSON.stringify({ dependencies: { hono: "^5.0.5" }, devDependencies: { vitest: "^5" } })],
		[`${AWS_FOLDER}/package.json`, JSON.stringify(awsManifest)],
		...otherFiles,
	])
}

// returns the declaring workspace of each package that one workspace can import, by package name
function listWorkspacesByPackage({ listImportablePackages }: NpmPackageFinder, workspace: string): object {
	const importablePackages = listImportablePackages(new Set([workspace]))
	return Object.fromEntries(
		importablePackages.map((importablePackage) => [importablePackage.packageName, importablePackage.workspace]),
	)
}

test("an import belongs to the nearest package.json that declares its package", () => {
	const packageFinder = createNpmPackageFinder(
		toServerManifests({ dependencies: { server: "file:../../" }, peerDependencies: { react: "^19" } }),
	)

	// expect the nearest declaration of each package, in every kind of dependency field
	expect(listWorkspacesByPackage(packageFinder, AWS_FOLDER)).toEqual({
		server: AWS_FOLDER,
		react: AWS_FOLDER,
		hono: "server",
		vitest: "server",
		zod: ".",
	})
	const { findDeclaringWorkspace } = packageFinder
	expect(findDeclaringWorkspace({ workspace: AWS_FOLDER, packageName: "hono" })).toBe("server")
	expect(findDeclaringWorkspace({ workspace: "server", packageName: "hono" })).toBe("server")
	expect(findDeclaringWorkspace({ workspace: ".", packageName: "hono" })).toBe(".")

	// expect no workspace for a package whose name only looks alike
	expect(findDeclaringWorkspace({ workspace: AWS_FOLDER, packageName: "@hono/aws-lambda" })).toBeUndefined()
})

test("the file's own declaration and an alias win over a parent's package", () => {
	const aliasedManifest = { optionalDependencies: { hono: "^4.9.0" }, dependencies: { "hono-next": "npm:hono@5.0.5" } }
	const { findDeclaringWorkspace } = createNpmPackageFinder(toServerManifests(aliasedManifest))
	expect(findDeclaringWorkspace({ workspace: AWS_FOLDER, packageName: "hono" })).toBe(AWS_FOLDER)
	expect(findDeclaringWorkspace({ workspace: AWS_FOLDER, packageName: "hono-next" })).toBe(AWS_FOLDER)
})

test("a lockfile and an unreadable package.json end the search", () => {
	// a lockfile or a broken package.json in the nested folder, and in the folder between it and the root
	for (const [boundaryPath, boundaryText, expectedWorkspaces] of [
		[`${AWS_FOLDER}/package-lock.json`, "{}", { server: AWS_FOLDER }],
		[`${AWS_FOLDER}/yarn.lock`, "", { server: AWS_FOLDER }],
		[`${AWS_FOLDER}/package.json`, "{broken", {}],
		["server/package.json", "{broken", { server: AWS_FOLDER }],
		["server/package.json", "", { server: AWS_FOLDER }],
		["server/pnpm-lock.yaml", "", { server: AWS_FOLDER, hono: "server", vitest: "server" }],
	] as const) {
		const serverFiles = toServerManifests({ dependencies: { server: "file:../../" } }, [[boundaryPath, boundaryText]])
		const packageFinder = createNpmPackageFinder(serverFiles)
		expect(listWorkspacesByPackage(packageFinder, AWS_FOLDER)).toEqual(expectedWorkspaces)
		const { hono: expectedWorkspace } = expectedWorkspaces as { hono?: string }
		expect(packageFinder.findDeclaringWorkspace({ workspace: AWS_FOLDER, packageName: "hono" })).toBe(expectedWorkspace)
	}
})

test("a parent's package counts for several workspaces only if one workspace has no nearer declaration", () => {
	const { listImportablePackages } = createNpmPackageFinder(
		new Map([
			["package.json", JSON.stringify({ dependencies: { hono: "^5.0.0" } })],
			["server/package.json", JSON.stringify({ dependencies: { hono: "^4.0.0" } })],
			["web/package.json", JSON.stringify({ dependencies: { react: "^19.0.0" } })],
		]),
	)
	const serverPackage = { workspace: "server", packageName: "hono" }
	const rootPackage = { workspace: ".", packageName: "hono" }

	// expect no package of the root, because both workspaces of the server use the server's package
	expect(listImportablePackages(new Set(["server/aws", "server/node/edge"]))).toEqual([serverPackage])

	// expect the root's package for a workspace beside the server and for the root itself
	const webPackage = { workspace: "web", packageName: "react" }
	expect(listImportablePackages(new Set(["server/aws", "web/app"]))).toEqual([serverPackage, rootPackage, webPackage])
	expect(listImportablePackages(new Set(["server/aws", "."]))).toEqual([serverPackage, rootPackage])
	expect(listImportablePackages(new Set())).toEqual([])
})

test("4,000 workspaces below a root with 8,000 packages need little work", () => {
	const rootDependencies = Object.fromEntries(Array.from({ length: 8_000 }, (_, i) => [`package-${i}`, "1.0.0"]))
	const workspaces = Array.from({ length: 4_000 }, (_, i) => `apps/server-${i}`)
	const workspaceFiles = new Map(workspaces.map((workspace) => [`${workspace}/package.json`, "{}"]))
	workspaceFiles.set("package.json", JSON.stringify({ dependencies: rootDependencies }))

	// search one package from each workspace, then list every importable package
	const startedAt = performance.now()
	const { findDeclaringWorkspace, listImportablePackages } = createNpmPackageFinder(workspaceFiles)
	expect(
		workspaces.every((workspace) => findDeclaringWorkspace({ workspace, packageName: "package-7999" }) === "."),
	).toBe(true)
	expect(listImportablePackages(new Set(workspaces))).toHaveLength(8_000)
	expect(performance.now() - startedAt).toBeLessThan(1_000)
})
