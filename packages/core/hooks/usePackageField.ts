// the package field of the Topic form, where an admin types the language and the name of a Skill's package

import type { Visibility } from "@carlnotes/contracts/enums"
import {
	canonicalSkillPackage,
	enabledSkillRegistries,
	packageSkill,
	type SkillRegistry,
} from "@carlnotes/contracts/packageSkills"
import { isFixedTopicSetting } from "@carlnotes/contracts/topicKinds"
import type { IncompleteSkill } from "@carlnotes/contracts/topicPayloads"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { useState } from "react"

// isNewSkill is true if the form makes a new Skill. incompleteSkill is what Make a Skill couldn't finish
export type SkillFormOptions = { isAdmin: boolean; isNewSkill: boolean; incompleteSkill?: IncompleteSkill }

// the package field, which only an admin has, and whether the Topic's kind makes it public
export type SkillPackageFieldState = {
	packageField?: {
		registry: SkillRegistry
		savedRegistry: SkillRegistry
		setRegistry: (registryName: string) => void
		packageName: string
		setPackageName: (packageName: string) => void
		isRequired: boolean
		// whether the package is still the one that the registry didn't confirm
		isPackageUnconfirmed: boolean
		savedPackageName: string
		skillVersion: number
		markPackageSaved: () => void
	}
	// whether the Topic's kind makes it public, as for a Skill and Releases. the form then offers no visibility
	isAlwaysPublic?: boolean
}

/**
 * Keeps the package field of the Topic form. Only an admin gets the field, for a new Skill or for a public Topic of a
 * kind that can have a package.
 */
export function usePackageField(
	topic: TopicResponse | undefined,
	formVisibility: Visibility,
	skillFormOptions?: SkillFormOptions,
): SkillPackageFieldState {
	// start with the Topic's package, or with the package of an incomplete Skill
	const draftedPackage = skillFormOptions?.incompleteSkill?.skillDraft.packageSkill
	const startingPackage = topic?.packageSkill ?? draftedPackage
	const [packageRegistry, setPackageRegistry] = useState<SkillRegistry>(startingPackage?.registry ?? "npm")
	const [packageName, setPackageName] = useState(startingPackage?.name ?? "")
	const [savedPackage, setSavedPackage] = useState({
		registry: topic?.packageSkill?.registry ?? "npm",
		name: topic?.packageSkill?.name ?? "",
		skillVersion: topic?.skillVersion ?? 0,
	})

	// let an admin name the package of a new Skill, or of a public Topic whose kind can have a package
	const isNewSkill = !!skillFormOptions?.isNewSkill && !topic
	const isPackageEditable =
		skillFormOptions?.isAdmin &&
		(isNewSkill ||
			(topic?.canEdit &&
				!isFixedTopicSetting(topic, "packageSkill") &&
				topic.visibility === "public" &&
				formVisibility === "public"))

	// the Topic counts as a Skill as soon as the form names a package, and every Skill is public
	const isSkill = isNewSkill || !!savedPackage.name || !!(isPackageEditable && packageName.trim())

	// clear the warning as soon as the admin changes the package's registry or name
	const isPackageUnconfirmed =
		skillFormOptions?.incompleteSkill?.missingField === "package" &&
		packageRegistry === draftedPackage?.registry &&
		packageName === draftedPackage.name
	return {
		isAlwaysPublic: isSkill || isFixedTopicSetting(topic, "visibility"),
		packageField: isPackageEditable
			? {
					registry: packageRegistry,
					savedRegistry: savedPackage.registry,
					setRegistry(registryName): void {
						const nextRegistry = enabledSkillRegistries.find((enabledRegistry) => enabledRegistry === registryName)
						if (nextRegistry) {
							setPackageRegistry(nextRegistry)
						}
					},
					packageName,
					setPackageName,
					savedPackageName: savedPackage.name,
					skillVersion: savedPackage.skillVersion,
					isRequired: isNewSkill,
					isPackageUnconfirmed,
					markPackageSaved: () =>
						setSavedPackage({
							registry: packageRegistry,
							name: toCanonicalPackageName(packageRegistry, packageName),
							skillVersion: savedPackage.skillVersion + 1,
						}),
				}
			: undefined,
	}
}

/**
 * Returns a valid package name as its registry spells it, or the trimmed text of an invalid package name.
 */
export function toCanonicalPackageName(packageRegistry: SkillRegistry, packageName: string): string {
	const parsedPackage = packageSkill.safeParse({ registry: packageRegistry, name: packageName })
	return parsedPackage.success ? canonicalSkillPackage(parsedPackage.data).name : packageName.trim()
}
