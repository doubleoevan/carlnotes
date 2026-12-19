// the names of Go files, packages and modules

import { toGitHubRepositoryUrl } from "@carlnotes/contracts/inspectionFindings"
import { toMajorVersion } from "./packageVersions"

/**
 * Checks whether a file is Go source.
 */
export function isGoPath(filePath: string): boolean {
	return filePath.endsWith(".go")
}

/**
 * Checks whether a Go file holds tests.
 */
export function isGoTestPath(filePath: string): boolean {
	return filePath.endsWith("_test.go")
}

/**
 * Checks whether a Go file declares package main, the package that a program starts from.
 */
export function isGoProgramFile(fileText: string): boolean {
	return /^package main\b/m.test(fileText)
}

/**
 * Finds the module that holds an imported package. The longest path wins. One module can sit inside another module.
 */
export function findGoModule(importPath: string, modulePaths: Iterable<string>): string | undefined {
	let closestModulePath: string | undefined
	for (const modulePath of modulePaths) {
		// a path inside a module starts with the module's own
		const isInModule = importPath === modulePath || importPath.startsWith(`${modulePath}/`)
		if (isInModule && modulePath.length > (closestModulePath?.length ?? 0)) {
			closestModulePath = modulePath
		}
	}
	return closestModulePath
}

/**
 * Returns the path of a module at another major version. Go gives each major from 2 a path of its own.
 */
export function toGoModulePath(modulePath: string, packageVersion: string): string {
	// gopkg.in ends every path in its major, including v0 and v1
	const majorVersion = toMajorVersion(packageVersion)
	if (modulePath.startsWith("gopkg.in/")) {
		return modulePath.replace(/\.v\d+$/, `.v${majorVersion}`)
	}

	// a version from before the module had a go.mod keeps the path without a major
	const basePath = toBaseModulePath(modulePath)
	return majorVersion < 2 || packageVersion.endsWith("+incompatible") ? basePath : `${basePath}/v${majorVersion}`
}

/**
 * Returns a module's folder in its GitHub repository and the repository's url, or null for a module elsewhere.
 */
export function toGitHubModule(modulePath: string): { repositoryUrl: string; directory: string } | null {
	const [moduleHost, githubOwner, githubName, ...moduleFolders] = toBaseModulePath(modulePath).split("/")
	if (moduleHost !== "github.com" || !githubOwner || !githubName) {
		return null
	}
	return { repositoryUrl: toGitHubRepositoryUrl({ githubOwner, githubName }), directory: moduleFolders.join("/") }
}

// a module path without the major version that ends it
function toBaseModulePath(modulePath: string): string {
	return modulePath.replace(/\/v\d+$/, "")
}
