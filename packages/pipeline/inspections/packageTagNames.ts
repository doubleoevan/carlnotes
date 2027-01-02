// tell which package a release tag or a repository names
import type { VersionTag } from "./packageVersions"
import type { RepositoryName } from "./repositoryReader"

// what a tag can put between a package's name and a version of the package, as in Serilog.Sinks.Email/v5.0.0
const NAME_SEPARATOR_PATTERN = /[-._/@]?v?$/i
// the start of a tag that names a version alone, as in v8.9.1
const PLAIN_TAG_PATTERN = /^v?$/i

/**
 * Checks whether a tag names a package in front of its version.
 */
export function isTagOfPackage({ tagPrefix }: VersionTag, packageName: string): boolean {
	return tagPrefix.replace(NAME_SEPARATOR_PATTERN, "").toLowerCase() === packageName.toLowerCase()
}

/**
 * Checks whether a tag names a version and nothing else.
 */
export function isPlainVersionTag({ tagPrefix }: VersionTag): boolean {
	return PLAIN_TAG_PATTERN.test(tagPrefix)
}

/**
 * Checks whether a repository has the name of a package. Serilog.AspNetCore is at serilog/serilog-aspnetcore, and
 * Ardalis.Result is at ardalis/Result.
 */
export function isRepositoryOfPackage({ githubOwner, githubName }: RepositoryName, packageName: string): boolean {
	const plainPackageName = toPlainName(packageName)
	return [githubName, githubOwner + githubName].some(
		(repositoryName) => toPlainName(repositoryName) === plainPackageName,
	)
}

/**
 * Checks whether a name is the last part of a package's name: next.js for next, core for @babel/core, and go-redis for
 * github.com/redis/go-redis/v9.
 */
export function isLastNamePartOfPackage({
	writtenName,
	packageName,
}: {
	writtenName: string
	packageName: string
}): boolean {
	return (
		toPlainName(writtenName.replace(/\.js$/i, "")) === toPlainName(toLastNamePart(packageName).replace(/\.js$/i, ""))
	)
}

/**
 * Returns the last part of a package's name, without the scope, group or path: core for @babel/core and go-redis for
 * github.com/redis/go-redis/v9.
 */
export function toLastNamePart(packageName: string): string {
	return withoutModuleMajorVersion(packageName).split(/[/:]/).at(-1) ?? packageName
}

/**
 * Returns a package's name without the major version of a Go module, which has a host in front of its path. The npm
 * package @acme/v2 keeps its name.
 */
export function withoutModuleMajorVersion(packageName: string): string {
	return packageName.replace(/^([\w-]+\.[^/]+\/.+)[/.]v\d+$/, "$1")
}

/**
 * Returns a name in lower case with nothing but its letters and digits.
 */
export function toPlainName(writtenName: string): string {
	return writtenName.toLowerCase().replaceAll(/[^a-z\d]/g, "")
}
