// collect the pages of Open Source Releases in the order of the list
// each page has the maker's notes about a major version

import { toCanonicalUrl } from "@carlnotes/contracts/canonicalUrl"
import { isSamePackage, type SkillRegistry, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { monthsBefore } from "../inspections/packageReleaseSupport"
import {
	chooseMajorReleases,
	type FindingPackage,
	type PlacedMajorRelease,
	type ReleaseFamily,
	toRelevanceScore,
} from "./chooseMajorReleases"
import { createPackageReader } from "./packageReader"
import { readMajorReleases } from "./readMajorReleases"
import { readRegistrySizes } from "./readRegistrySizes"
import { isPackageInReleaseNotes, readReleaseNotes } from "./readReleaseNotes"
import type { ReleaseNotes } from "./repositoryReleaseNotes"
import { createSkillLookup } from "./skillLookup"

// the list shows releases of the last year, or of the last two years if one year has too few
const RELEASE_WINDOW_MONTHS = [12, 24]

// a spare page takes the place of a page that the review drops, for example as unsafe
const SPARE_PAGE_COUNT = 10

/** A page about a major version, with the package and the version that its Finding stores. */
export type ReleasePage = FindingPackage & {
	url: string
	title: string
	relevanceScore: number
	// what the maker wrote. a page of the last Scan has null if its package can't be read now
	releaseNotesText: string | null
}

/** The page of a Finding that the Topic has from its last Scan. An exempt Finding takes no place on the list. */
export type FindingPage = ReleasePage & { isExemptFinding: boolean }

type CollectReleasePagesOptions = {
	findingPages: FindingPage[]
	// how many places the list has
	maxTopicFindings: number
	now: Date
	signal?: AbortSignal
}

/**
 * Returns the pages of the list with some spare pages, the best first, and the registries that can't be read in full.
 * The page of an unread package stays as it is. Throws an error if GitHub doesn't respond or nothing can be read.
 */
export async function collectReleasePages({
	findingPages,
	maxTopicFindings,
	now,
	signal,
}: CollectReleasePagesOptions): Promise<{ releasePages: ReleasePage[]; unreadRegistries: SkillRegistry[] }> {
	// no package can join or leave the list without the sizes and the Skills
	const [registrySizes, hasSkill] = await Promise.all([readRegistrySizes(now, signal), createSkillLookup(signal)])
	const { majorReleases, unreadRegistries, unreadPackageKeys } = await readMajorReleases({ now, signal })

	// keep the pages whose package can't be read now
	const pagesWithoutSkill = findingPages.filter(({ packageKey }) => !hasSkill(packageKey))
	const listedPages = pagesWithoutSkill.filter(({ isExemptFinding }) => !isExemptFinding)
	const keptPages = listedPages.filter(
		({ packageKey }) =>
			unreadRegistries.includes(skillPackageFromKey(packageKey).registry) ||
			unreadPackageKeys.some((unreadPackageKey) => isSamePackage(unreadPackageKey, packageKey)),
	)

	// read the notes about the last year's releases, and about the last two years' releases if one year has too few
	// the second round uses the notes again that the first round read
	let releasePages: ReleasePage[] = []
	const releaseNotesByPackageKey: ReleaseNotesByPackageKey = new Map()
	for (const releaseWindowMonths of RELEASE_WINDOW_MONTHS) {
		const releaseFamilies = chooseMajorReleases({
			majorReleases,
			registrySizes,
			releasedAfter: new Date(monthsBefore(now, releaseWindowMonths)),
			hasSkill,
			listedPackages: listedPages,
			exemptPackages: pagesWithoutSkill.filter(({ isExemptFinding }) => isExemptFinding),
		})
		const pageLimit = maxTopicFindings + SPARE_PAGE_COUNT
		releasePages = await readReleasePagesInOrder({
			releaseFamilies,
			releaseNotesByPackageKey,
			findingPages,
			listedPages,
			keptPages,
			pageLimit,
			signal,
		})
		if (releasePages.length >= maxTopicFindings) {
			break
		}
	}

	// name the registry of every page that stayed as it was
	const keptPageRegistries = releasePages
		.filter(({ releaseNotesText }) => releaseNotesText === null)
		.map(({ packageKey }) => skillPackageFromKey(packageKey).registry)
	if (releasePages.length === 0 && unreadRegistries.length > 0) {
		throw new Error("No package registry returned a new major version")
	}
	return { releasePages, unreadRegistries: [...new Set([...unreadRegistries, ...keptPageRegistries])] }
}

// the notes that were read about each package, or null if its maker explains nothing
type ReleaseNotesByPackageKey = Map<string, ReleaseNotes | null>

type ReadReleasePagesInOrderOptions = Pick<CollectReleasePagesOptions, "findingPages" | "signal"> & {
	releaseFamilies: ReleaseFamily[]
	releaseNotesByPackageKey: ReleaseNotesByPackageKey
	listedPages: FindingPage[]
	keptPages: FindingPage[]
	pageLimit: number
}

// read the notes of one family after the other until enough pages rank before the next family
async function readReleasePagesInOrder({
	releaseFamilies,
	releaseNotesByPackageKey,
	findingPages,
	listedPages,
	keptPages,
	pageLimit,
	signal,
}: ReadReleasePagesInOrderOptions): Promise<ReleasePage[]> {
	const packageKeyByUrl = new Map(findingPages.map(({ url, packageKey }) => [url, packageKey]))
	const releasePages: ReleasePage[] = [...keptPages]
	const readPackage = createPackageReader(signal)
	for (const releaseFamily of releaseFamilies) {
		// a kept page can rank below the next family
		const familyRelevanceScore = toRelevanceScore(releaseFamily.rankingPoints)
		if (releasePages.filter(({ relevanceScore }) => relevanceScore >= familyRelevanceScore).length >= pageLimit) {
			break
		}

		// one page explains the packages of only one family
		const { majorRelease, otherMajorReleases } = releaseFamily
		const isPackageInFamily = (packageKey: string): boolean =>
			[majorRelease, ...otherMajorReleases].some((familyMajorRelease) =>
				isSamePackage(familyMajorRelease.packageKey, packageKey),
			)

		// a page that explains another family can't be the page of this family
		const isTakenPage = (pageUrl: string): boolean => {
			const packageKeyOfPage = packageKeyByUrl.get(toCanonicalUrl(pageUrl))
			return packageKeyOfPage !== undefined && !isPackageInFamily(packageKeyOfPage)
		}

		// a listed package keeps its page if its notes can't be read now
		const releasePage = await readPackage(majorRelease.packageKey, (packageSignal) =>
			readFamilyPage(releaseFamily, { releaseNotesByPackageKey, isTakenPage, signal: packageSignal }),
		)
		const pageOfFamily =
			releasePage === undefined ? listedPages.find(({ packageKey }) => isPackageInFamily(packageKey)) : releasePage

		// the next families can't have this page
		if (pageOfFamily) {
			releasePages.push(pageOfFamily)
			packageKeyByUrl.set(pageOfFamily.url, pageOfFamily.packageKey)
		}
	}
	return releasePages
		.toSorted(
			(firstReleasePage, secondReleasePage) => secondReleasePage.relevanceScore - firstReleasePage.relevanceScore,
		)
		.slice(0, pageLimit)
}

type ReadFamilyPageOptions = {
	releaseNotesByPackageKey: ReleaseNotesByPackageKey
	// whether a page belongs to the Finding of another package
	isTakenPage: (pageUrl: string) => boolean
	signal: AbortSignal
}

// the page of a family, or null if its maker explains nothing
async function readFamilyPage(
	{ majorRelease, otherMajorReleases, hasPackageWithSkill, rankingPoints }: ReleaseFamily,
	{ releaseNotesByPackageKey, isTakenPage, signal }: ReadFamilyPageOptions,
): Promise<ReleasePage | null> {
	// another family can have taken the page since the notes were read
	let releaseNotes = releaseNotesByPackageKey.get(majorRelease.packageKey)
	if (releaseNotes === undefined || (releaseNotes && isTakenPage(releaseNotes.url))) {
		releaseNotes = await readReleaseNotes(majorRelease, { isTakenPage, signal })
		releaseNotesByPackageKey.set(majorRelease.packageKey, releaseNotes)
	}
	if (!releaseNotes) {
		return null
	}

	// the Skill explains the version already, so the notes have to name one of the other packages
	const namedMajorRelease = hasPackageWithSkill
		? [majorRelease, ...otherMajorReleases].find((familyMajorRelease) =>
				isPackageInReleaseNotes(releaseNotes, familyMajorRelease),
			)
		: majorRelease
	return namedMajorRelease ? toReleasePage({ majorRelease: namedMajorRelease, releaseNotes, rankingPoints }) : null
}

type ToReleasePageOptions = { majorRelease: PlacedMajorRelease; releaseNotes: ReleaseNotes; rankingPoints: number }

function toReleasePage({ majorRelease, releaseNotes, rankingPoints }: ToReleasePageOptions): ReleasePage {
	const { packageKey, packageName, packageVersion } = majorRelease
	return {
		url: toCanonicalUrl(releaseNotes.url),
		title: `${packageName} ${packageVersion}`,
		packageKey,
		packageVersion,
		relevanceScore: toRelevanceScore(rankingPoints),
		releaseNotesText: releaseNotes.releaseNotesText,
	}
}
