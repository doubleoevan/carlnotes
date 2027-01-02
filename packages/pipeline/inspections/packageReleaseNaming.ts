// decide how a repository's tags and changelog name one package's versions, by the rule of the package's ecosystem

import { toVersionHeadings } from "./gemChangelogHeadings"
import { NEWEST_COMMIT, readGemReleaseTags } from "./gemReleaseTags"
import { readArtifactReleaseTags } from "./mavenReleaseTags"
import { readNugetReleaseTags } from "./nugetReleaseTags"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import type { PackageUpstream, SharedEvidenceOptions, UpstreamReleases } from "./packageUpstreamEvidence"
import { isStableVersion, toVersionRules } from "./packageVersions"
import {
	isRepositoryPath,
	type RepositoryName,
	type RepositoryReader,
	type RepositoryRelease,
} from "./repositoryReader"
import { readCrateReleaseTags } from "./rustReleaseTags"

// how a repository's tags and changelog name one package's versions
export type ReleaseNaming = {
	// the version that a tag names, or an empty string for another package's tag
	toTagVersion: (tagName: string) => string
	toHeadingVersion: (headingVersionText: string) => string
	// turns the headings that name a version into Markdown, for a gem's changelog in another form
	toVersionHeadings?: (changelogText: string) => string
	// the tag of the latest release. the changelog is read at the tag if the release notes leave a version out
	latestTagName: string
	// a crate's folder at the latest tag. crates.io names no folder, so the manifests at the tag place the crate
	changelogDirectory?: string
	isChangelogShared: boolean
	// why the naming may leave a version out, if a read that decides the naming failed
	packageCoverageReason?: string
}

/**
 * Chooses how the ecosystem's tags name the package's versions.
 */
export async function toReleaseNaming(options: SharedEvidenceOptions): Promise<ReleaseNaming> {
	const { releaseEvidence, upstream, sharedReleases } = options
	if (upstream.ecosystem === "swift" || upstream.ecosystem === "cocoapods") {
		const releaseVersion = (tag: string): string => tag.replace(/^v/, "")
		return {
			toTagVersion: releaseVersion,
			toHeadingVersion: releaseVersion,
			latestTagName: upstream.linkedTagName ?? releaseEvidence.latestStablePackageVersion,
			isChangelogShared: false,
		}
	}
	if (upstream.ecosystem === "go") {
		return toGoReleaseNaming(releaseEvidence, upstream, sharedReleases)
	}
	// the naming of a crate, a Maven artifact, a NuGet package and a gem can need reads
	if (upstream.ecosystem === "cargo") {
		return toCrateReleaseNaming(options)
	}
	if (upstream.ecosystem === "maven") {
		return toMavenReleaseNaming(options)
	}
	// find the tags of a NuGet package by its name, its commits and its changelog
	if (upstream.ecosystem === "nuget") {
		return toNugetReleaseNaming(options)
	}
	if (upstream.ecosystem === "rubygems") {
		return toGemReleaseNaming(options)
	}
	// name the releases of a Composer package by its versions alone
	if (upstream.ecosystem === "composer") {
		return toComposerReleaseNaming(releaseEvidence)
	}
	return toPackageReleaseNaming(options)
}

// Cargo sets no rule for tags. a tag with the crate's name is the crate's own, and a manifest at a bare version tag
// decides whether the tag is the crate's
async function toCrateReleaseNaming({
	releaseEvidence,
	upstream,
	sharedReleases,
	reader,
	repository,
	asOf,
}: SharedEvidenceOptions): Promise<ReleaseNaming> {
	// the repository's crates share the root manifests that any one of them read
	sharedReleases.rootManifestReads ??= new Map()
	const { toTagVersion, latestTag, hasFailedRead } = await readCrateReleaseTags({
		reader,
		repository,
		crateName: upstream.packageName,
		repositoryReleases: sharedReleases.releases,
		rootManifestReads: sharedReleases.rootManifestReads,
		asOf,
		latestStableVersion: releaseEvidence.latestStablePackageVersion,
		earliestInstalledVersion: upstream.earliestInstalledVersion,
		isPublished: (packageVersion) => isPublished(releaseEvidence, packageVersion),
	})

	// read the changelog in the crate's own folder at the latest tag. no tag for the crate leaves no changelog to read
	return {
		toTagVersion,
		toHeadingVersion: (headingVersionText) => headingVersionText,
		latestTagName: latestTag?.tagName ?? "",
		changelogDirectory: latestTag?.directory,
		isChangelogShared: !latestTag,
		packageCoverageReason: hasFailedRead ? "Couldn’t read Cargo.toml at some of the release tags." : undefined,
	}
}

// one tag of a Maven repository often stands for dozens of artifacts. a tag counts only with evidence that names this
// artifact. its POM, the tag itself or a root build file that builds nothing else gives that evidence
async function toMavenReleaseNaming({
	releaseEvidence,
	upstream: { packageName, earliestInstalledVersion = "", readReleaseTag },
	sharedReleases,
	reader: repositoryReader,
	repository,
	asOf,
}: SharedEvidenceOptions): Promise<ReleaseNaming> {
	// the repository's artifacts share the root build files that any one of them read
	sharedReleases.rootArtifactReads ??= new Map()
	const { versionByTagName, toListedVersion, latestTagName, isOnlyArtifact, hasFailedRead } =
		await readArtifactReleaseTags({
			reader: repositoryReader,
			repository,
			artifactId: packageName.slice(packageName.indexOf(":") + 1),
			releases: sharedReleases.releases,
			rootArtifactReads: sharedReleases.rootArtifactReads,
			readReleaseTag,
			asOf,
			listedVersions: Object.keys(releaseEvidence.packageMetadataByVersion),
			latestStableVersion: releaseEvidence.latestStablePackageVersion,
			earliestInstalledVersion,
		})

	// a changelog at the root describes the artifact only if the repository builds no other one
	return {
		toTagVersion: (tagName) => versionByTagName.get(tagName) ?? "",
		toHeadingVersion: toListedVersion,
		latestTagName,
		isChangelogShared: !isOnlyArtifact,
		packageCoverageReason: hasFailedRead ? "Couldn’t read the root build file at every release tag." : undefined,
	}
}

// one repository often builds dozens of NuGet packages. a tag counts only with evidence that names this package
async function toNugetReleaseNaming({
	releaseEvidence: { latestStablePackageVersion, packageMetadataByVersion },
	upstream: { packageName, changelog, earliestInstalledVersion, readReleaseCommit },
	sharedReleases,
	reader: repositoryReader,
	repository,
	asOf,
}: SharedEvidenceOptions): Promise<ReleaseNaming> {
	// the repository's packages share the commits of its tags. a package that links its changelog needs none of them
	sharedReleases.tagCommitCache ??= new Map()
	const { versionByTagName, toListedVersion, isNamedRepository, hasFailedRead } = await readNugetReleaseTags({
		reader: repositoryReader,
		repository,
		packageName,
		releases: sharedReleases.releases,
		tagCommitCache: sharedReleases.tagCommitCache,
		readReleaseCommit: changelog ? undefined : readReleaseCommit,
		asOf,
		listedVersions: Object.keys(packageMetadataByVersion),
		earliestInstalledVersion,
	})

	// a changelog at the root is the package's if the package links it, or if the plain tags are the package's too
	const [latestTagName = ""] =
		versionByTagName.entries().find(([, releaseVersion]) => releaseVersion === latestStablePackageVersion) ?? []
	const hasPlainTags = isNamedRepository || /^v?\d/i.test(latestTagName)
	return {
		toTagVersion: (tagName) => versionByTagName.get(tagName) ?? "",
		toHeadingVersion: toListedVersion,
		latestTagName: latestTagName || (changelog?.commitOrTag ?? ""),
		isChangelogShared: !changelog && !hasPlainTags,
		packageCoverageReason: hasFailedRead ? "Couldn’t read the commit of every release tag." : undefined,
	}
}

// one repository can hold several gems. a tag or a changelog counts only with evidence that names this gem
async function toGemReleaseNaming({
	releaseEvidence: { packageMetadataByVersion },
	upstream: { packageName, changelog, linkedTagName },
	reader: repositoryReader,
	repository,
}: SharedEvidenceOptions): Promise<ReleaseNaming> {
	const { toTagVersion, toListedVersion, hasPlainTags, hasFailedRead } = await readGemReleaseTags({
		reader: repositoryReader,
		repository,
		gemName: packageName,
		listedVersions: Object.keys(packageMetadataByVersion),
		linkedTagName,
	})

	// a changelog that the gem does not link is read at the tag that it links or at the newest commit
	return {
		toTagVersion,
		toHeadingVersion: toListedVersion,
		toVersionHeadings: (changelogText) =>
			toVersionHeadings(changelogText, [packageName, repository.githubName, repository.githubOwner]),
		latestTagName: changelog?.commitOrTag ?? linkedTagName ?? NEWEST_COMMIT,
		isChangelogShared: !changelog && !hasPlainTags,
		packageCoverageReason: hasFailedRead ? "Couldn’t read the gemspec at the root of the repository." : undefined,
	}
}

// a repository on Packagist holds one package, so each tag that names a listed version is a release of the package
function toComposerReleaseNaming({
	latestStablePackageVersion,
	packageMetadataByVersion,
}: PackageReleaseEvidence): ReleaseNaming {
	const listedVersionByNumbers = new Map(
		Object.keys(packageMetadataByVersion).map((listedVersion) => [toVersionNumbers(listedVersion), listedVersion]),
	)
	const toListedVersion = (versionText: string): string =>
		listedVersionByNumbers.get(toVersionNumbers(versionText)) ?? ""
	return {
		toTagVersion: toListedVersion,
		toHeadingVersion: toListedVersion,
		latestTagName: latestStablePackageVersion,
		isChangelogShared: false,
	}
}

// Packagist can list the tag v7.4.0 or release-7.4.0 as 7.4.0, and a heading can name the release 7.4
function toVersionNumbers(versionText: string): string {
	return versionText.replace(/^(?:release-)?v?/i, "").replace(/(?<!\.0)(?:\.0)+$/, "")
}

// Require complete evidence before assigning bare tags to an npm or PyPI package.
async function toPackageReleaseNaming(options: SharedEvidenceOptions): Promise<ReleaseNaming> {
	const {
		releaseEvidence: { latestStablePackageVersion },
		upstream: { packageName, directory: packageDirectory },
		sharedReleases: { releases: repositoryReleases, incomplete: hasUnreadReleases, rootPackage },
		reader: repositoryReader,
		repository: githubRepository,
	} = options
	const packageTagPrefix = `${packageName}@`

	// a repository can tag its main package with bare versions and its other packages by name. null means a failed read
	const isMainPackage =
		!!packageDirectory &&
		(await isMainRepositoryPackage({
			repositoryReader,
			githubRepository,
			repositoryReleases,
			packageName,
			packageDirectory,
			latestStablePackageVersion,
		}).catch(() => null))

	// a matching root manifest alone does not prove that bare tags belong to this package
	const hasSiblingTags = repositoryReleases.some(
		({ tagName }) => tagName.includes("@") && !tagName.startsWith(packageTagPrefix),
	)
	const isScoped =
		!isMainPackage && (!!packageDirectory || hasUnreadReleases || hasSiblingTags || rootPackage !== packageName)

	// a scoped package's own tags start with its name. a bare tag belongs to another package
	return {
		toTagVersion: (tagName) => {
			if (tagName.startsWith(packageTagPrefix)) {
				return tagName.slice(packageTagPrefix.length)
			}
			return isScoped ? "" : tagName.replace(/^v/, "")
		},
		toHeadingVersion: (headingVersionText) => headingVersionText,
		latestTagName: isScoped
			? `${packageTagPrefix}${latestStablePackageVersion}`
			: toBareTagName(repositoryReleases, latestStablePackageVersion),
		isChangelogShared: isScoped && !packageDirectory,
		packageCoverageReason:
			isMainPackage === null ? "Couldn’t read package.json at the tag of the latest release." : undefined,
	}
}

type IsMainRepositoryPackageOptions = {
	repositoryReader: RepositoryReader
	githubRepository: RepositoryName
	repositoryReleases: RepositoryRelease[]
	packageName: string
	// the package's folder and latest stable version, both from the package's registry
	packageDirectory: string
	latestStablePackageVersion: string
}

/**
 * Checks whether a repository tags the npm package in a folder with bare versions. Then no tag starts with the
 * package's name, and the folder's package.json at the latest version's tag has the package's name and version.
 */
export async function isMainRepositoryPackage({
	repositoryReader,
	githubRepository,
	repositoryReleases,
	packageName,
	packageDirectory,
	latestStablePackageVersion,
}: IsMainRepositoryPackageOptions): Promise<boolean> {
	const manifestPath = `${packageDirectory}/package.json`
	const hasPackageTags = repositoryReleases.some(({ tagName }) => tagName.startsWith(`${packageName}@`))
	if (hasPackageTags || !isRepositoryPath(manifestPath)) {
		return false
	}

	// read package.json at the tag. a missing tag or file returns no text and can never match
	const latestTagName = toBareTagName(repositoryReleases, latestStablePackageVersion)
	const manifestText = await repositoryReader.readFileAtTag?.(githubRepository, latestTagName, manifestPath)
	const npmManifest: { name?: unknown; version?: unknown } | null = JSON.parse(manifestText ?? "null")
	return npmManifest?.name === packageName && npmManifest.version === latestStablePackageVersion
}

// returns the bare tag of a version as the version's release writes it, or the version after a v by default
function toBareTagName(repositoryReleases: RepositoryRelease[], packageVersion: string): string {
	return (
		repositoryReleases.find(({ tagName }) => tagName.replace(/^v/, "") === packageVersion)?.tagName ??
		`v${packageVersion}`
	)
}

// Go puts a module's folder before the version in its tag. a bare version is always a version of the root module
function toGoReleaseNaming(
	{ latestStablePackageVersion, packageMetadataByVersion }: PackageReleaseEvidence,
	{ directory }: PackageUpstream,
	sharedReleases: UpstreamReleases,
): ReleaseNaming {
	// a release from before the module had a go.mod is listed with a suffix that its tag leaves out
	const tagPrefix = directory ? `${directory}/` : ""
	const toListedVersion = (version: string): string =>
		Object.hasOwn(packageMetadataByVersion, version) ? version : `${version}+incompatible`
	const hasSiblingTags = sharedReleases.releases.some(({ tagName }) => /\/v\d/.test(tagName))
	return {
		toTagVersion: (tagName) => {
			const tagVersion = tagName.startsWith(tagPrefix) ? tagName.slice(tagPrefix.length) : ""
			return isStableVersion(tagVersion) ? toListedVersion(tagVersion) : ""
		},
		toHeadingVersion: (headingVersionText) => toListedVersion(`v${headingVersionText}`),
		latestTagName: `${tagPrefix}${latestStablePackageVersion.replace("+incompatible", "")}`,
		isChangelogShared: !directory && hasSiblingTags,
	}
}

/**
 * Returns whether a version is a stable version that the package's registry lists.
 */
export function isPublished(releaseEvidence: PackageReleaseEvidence, packageVersion: string): boolean {
	return (
		toVersionRules(releaseEvidence.ecosystem).isStableVersion(packageVersion) &&
		Object.hasOwn(releaseEvidence.packageMetadataByVersion, packageVersion)
	)
}
