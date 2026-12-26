// read a Gemfile.lock: the version, the source and the needs of each gem that a Ruby project installs

import type { GemSource } from "@carlnotes/contracts/sourceReaderManifests"
import { isGemVersion } from "./rubyGemVersions"

/** A gem that another gem needs, with the versions that it allows. */
export type NeededGem = { gemName: string; versionRequirements: string[] }

export type LockedGem = {
	gemVersion: string
	gemSource: GemSource
	neededGems: NeededGem[]
	// the sha256 of the gem's file. a gem with a file for each platform keeps the first one
	lockChecksum?: string
	// whether the lock lists the gem at a second version, as a broken merge can leave it
	hasSecondVersion: boolean
}

export type GemfileLock = {
	gemsByName: Map<string, LockedGem>
	// the folders of the gems that the project loads with `path:`, as the lock writes them
	gemFolders: string[]
	rubyVersion?: string
}

// the sections that list gems, by where Bundler takes their gems from
const GIT_SECTION = "GIT"
const FOLDER_SECTION = "PATH"
const GEM_SECTIONS = [GIT_SECTION, FOLDER_SECTION, "GEM", "PLUGIN SOURCE"]

// the lines of a section: an address or a folder, a gem with its version and platform, and a gem that this one needs
const REMOTE_PATTERN = /^ {2}remote: (.+)$/
const LOCKED_GEM_PATTERN = /^ {4}(\S+) \(([^-()\s]+)(?:-[^()\s]+)?\)$/
const NEEDED_GEM_PATTERN = /^ {6}(\S+)(?: \(([^()]*)\))?$/

// a gem with the checksums of one file, and the version of Ruby. Bundler 4 writes one space less before the word ruby
const CHECKSUM_PATTERN = /^ {2}(\S+) \(([^-()\s]+)(?:-[^()\s]+)?\) (?:\S*,)?sha256=([0-9a-f]{64})\b/
const RUBY_VERSION_PATTERN = /^ {2,3}ruby (\d+(?:\.\d+)*)/m

// RubyGems.org and gem.coop, which copies every public gem of RubyGems.org. a path on either server is another source
const RUBYGEMS_ADDRESS_PATTERN = /^https?:\/\/(?:(?:index\.|www\.)?rubygems\.org|gem\.coop)\/?$/

// the marks of a merge that is not finished. Bundler refuses such a lock
const MERGE_CONFLICT_PATTERN = /<{7}|={7}|>{7}|\|{7}/

// a longer line names no gem that Bundler wrote
const MAX_LINE_LENGTH = 1000

// a name starts with a letter or a digit. a name reaches a request and a Fix Prompt, so no other text counts as a name
const GEM_NAME_PATTERN = /^[a-zA-Z0-9][\w.-]*$/
const MAX_GEM_NAME_LENGTH = 255

/**
 * Checks whether RubyGems.org could list a gem of this name.
 */
export function isGemName(gemName: string): boolean {
	return gemName.length <= MAX_GEM_NAME_LENGTH && GEM_NAME_PATTERN.test(gemName)
}

/**
 * Reads the installed gems of a lock. Returns undefined for a lock with an unfinished merge and for a text that is no
 * lock.
 */
export function readGemfileLock(lockText: string): GemfileLock | undefined {
	if (MERGE_CONFLICT_PATTERN.test(lockText)) {
		return undefined
	}

	// read each section up to the next line that starts with a capital. a section of a later Bundler is left out
	const gemfileLock: GemfileLock = { gemsByName: new Map(), gemFolders: [] }
	let hasGemSection = false
	for (const sectionText of lockText.split(/^(?=[A-Z])/m)) {
		const [sectionName = "", ...sectionLines] = sectionText.trimEnd().split(/\r?\n/)
		if (GEM_SECTIONS.includes(sectionName)) {
			hasGemSection = true
			addLockedGems(gemfileLock, { sectionName, sectionLines })
		}

		// the checksums follow the gems that they belong to
		if (sectionName === "CHECKSUMS") {
			addChecksums(gemfileLock, sectionLines)
		}
		if (sectionName === "RUBY VERSION") {
			gemfileLock.rubyVersion = sectionText.match(RUBY_VERSION_PATTERN)?.[1]
		}
	}

	// Bundler writes one of these sections for a project with no gem too
	return hasGemSection ? gemfileLock : undefined
}

type LockSection = { sectionName: string; sectionLines: string[] }

function addLockedGems(gemfileLock: GemfileLock, { sectionName, sectionLines }: LockSection): void {
	const remoteAddresses = sectionLines.flatMap((sectionLine) => sectionLine.match(REMOTE_PATTERN)?.[1] ?? [])
	const gemSource = toGemSource(sectionName, remoteAddresses)
	if (gemSource === "folder") {
		gemfileLock.gemFolders.push(...remoteAddresses)
	}

	// add each gem with the gems of the deeper lines below it
	let lockedGem: LockedGem | undefined
	for (const sectionLine of sectionLines.filter(({ length }) => length <= MAX_LINE_LENGTH)) {
		const [, gemName, gemVersion] = sectionLine.match(LOCKED_GEM_PATTERN) ?? []
		if (gemName && gemVersion) {
			lockedGem = addLockedGem(gemfileLock, { gemName, gemVersion, gemSource })
			continue
		}

		// read the gems that this gem needs
		const [, neededGemName, requirementText] = sectionLine.match(NEEDED_GEM_PATTERN) ?? []
		if (neededGemName && isGemName(neededGemName)) {
			lockedGem?.neededGems.push({ gemName: neededGemName, versionRequirements: requirementText?.split(", ") ?? [] })
		}
	}
}

// the address of a server never leaves this module, because it can be private
function toGemSource(sectionName: string, remoteAddresses: string[]): GemSource {
	if (sectionName === GIT_SECTION) {
		return "git"
	}
	if (sectionName === FOLDER_SECTION) {
		return "folder"
	}

	// Bundler can take each gem of a section from any of its servers
	const rubygemsAddresses = remoteAddresses.filter((remoteAddress) => RUBYGEMS_ADDRESS_PATTERN.test(remoteAddress))
	if (!rubygemsAddresses.length) {
		return "otherServer"
	}
	return rubygemsAddresses.length === remoteAddresses.length ? "rubyGems" : "unknown"
}

type AddLockedGemOptions = Pick<LockedGem, "gemVersion" | "gemSource"> & { gemName: string }

// the rows of a gem for several platforms are one gem. returns undefined for a row that names no gem
function addLockedGem(
	{ gemsByName }: GemfileLock,
	{ gemName, gemVersion, gemSource }: AddLockedGemOptions,
): LockedGem | undefined {
	if (!isGemName(gemName) || !isGemVersion(gemVersion)) {
		return undefined
	}
	const lockedGem = gemsByName.getOrInsertComputed(gemName, () => ({
		gemVersion,
		gemSource,
		neededGems: [],
		hasSecondVersion: false,
	}))
	lockedGem.hasSecondVersion ||= lockedGem.gemVersion !== gemVersion
	return lockedGem
}

function addChecksums({ gemsByName }: GemfileLock, sectionLines: string[]): void {
	for (const sectionLine of sectionLines.filter(({ length }) => length <= MAX_LINE_LENGTH)) {
		const [, gemName = "", gemVersion, lockChecksum] = sectionLine.match(CHECKSUM_PATTERN) ?? []
		const lockedGem = gemsByName.get(gemName)

		// a checksum of another version says nothing about the installed one
		if (lockedGem && lockedGem.gemVersion === gemVersion) {
			lockedGem.lockChecksum ??= lockChecksum
		}
	}
}
