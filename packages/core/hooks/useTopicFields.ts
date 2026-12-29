import {
	canonicalSkillPackage,
	enabledSkillRegistries,
	packageSkill,
	type SkillRegistry,
} from "@carlnotes/contracts/packageSkills"
// the editable topic fields for the edit modal, and the payload they save as

import { toDeviceTimeZone } from "@carlnotes/client/deviceTimeZone"
import {
	type DayOfWeek,
	type Frequency,
	maxTopicFindingsOptions,
	type ScheduledInspectionFrequency,
	toKnownDayOfWeek,
	toKnownFrequency,
	toKnownWeekOfMonth,
	type Visibility,
	type WeekOfMonth,
} from "@carlnotes/contracts/enums"
import { DEFAULT_SOURCES, toCustomSourceOption, toDefaultSource } from "@carlnotes/contracts/sources"
import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { MAX_ATTACHMENT_CONTEXT_CHARS, type TopicResponse } from "@carlnotes/contracts/topics"
import { type Dispatch, type SetStateAction, useState } from "react"
import { toPossibleSourceUrls } from "../lib/topicPromptUrls"
import { toDeviceTimeZoneTopicSchedule, toInspectionScheduledSlotFrequency } from "../lib/topicSchedule"

export type AddedSource = { optionKey: string; value: string; name?: string }

// every editable field with its setter, plus what the modal derives from them
export type TopicFields<Attachment> = {
	packageField?: {
		registry: SkillRegistry
		previousRegistry: SkillRegistry
		setRegistry: (value: string) => void
		name: string
		setName: (value: string) => void
		required: boolean
		previous: string
		version: number
		markSaved: () => void
	}
	isSkillPublic?: boolean
	// receiving Sources use dedicated actions and still occupy the shared ten-Source limit
	name: string
	setName: (name: string) => void
	prompt: string
	setPrompt: (prompt: string) => void
	tags: string[]
	setTags: (tags: string[]) => void
	// the schedule: how often, at what time, and on which day for weekly
	frequency: Frequency
	setFrequency: (frequency: Frequency) => void
	scheduledTime: string
	setScheduledTime: (scheduledTime: string) => void
	scheduledDayOfWeek: DayOfWeek
	setScheduledDayOfWeek: (scheduledDayOfWeek: DayOfWeek) => void
	// the inspection frequency and the week of the month of a monthly scan or inspection
	scheduledFrequency?: ScheduledInspectionFrequency
	setScheduledFrequency?: (frequency: ScheduledInspectionFrequency) => void
	scheduledWeekOfMonth: WeekOfMonth
	setScheduledWeekOfMonth: (scheduledWeekOfMonth: WeekOfMonth) => void
	// the time zone the schedule is read in, the device's time zone, and the time zone button that moves the schedule
	// to the device's
	scheduledTimeZone: string
	deviceTimeZone: string
	useDeviceTimeZone: () => void
	// whether an existing Topic's schedule is paused, which a changed schedule field turns off, and none for a new Topic
	isSchedulePaused?: boolean
	setIsSchedulePaused: (isSchedulePaused: boolean) => void
	// the pause the form loaded, so a save that left it alone sends none and keeps another editor's
	loadedIsSchedulePaused?: boolean
	// who may see the topic and how many findings a scan keeps
	visibility: Visibility
	setVisibility: (visibility: Visibility) => void
	maxTopicFindings: number
	setMaxTopicFindings: (maxTopicFindings: number) => void
	// whether the topic's podcast is on
	isPodcastEnabled: boolean
	setIsPodcastEnabled: (isPodcastEnabled: boolean) => void
	isPodcastCommentsEnabled: boolean
	setIsPodcastCommentsEnabled: (isPodcastCommentsEnabled: boolean) => void
	// the subscriber invites queued for the save
	emailInvites: string[]
	setEmailInvites: (emailInvites: string[]) => void
	usernameInvites: string[]
	setUsernameInvites: (usernameInvites: string[]) => void
	// the sources: the default ones toggled on, the custom ones kept, and the ones newly added
	defaultSourceKeys: string[]
	setDefaultSourceKeys: (defaultSourceKeys: string[]) => void
	keptSources: TopicResponse["sources"]
	setKeptSources: (keptSources: TopicResponse["sources"]) => void
	addedSources: AddedSource[]
	setAddedSources: (addedSources: AddedSource[]) => void
	// the attachments already stored and the files staged to upload with the save
	keptAttachments: TopicResponse["attachments"]
	setKeptAttachments: (keptAttachments: TopicResponse["attachments"]) => void
	pendingFiles: Attachment[]
	setPendingFiles: Dispatch<SetStateAction<Attachment[]>>
	// the urls written in the prompt that are still set to become Sources, and the way to drop one
	promptSourceUrls: string[]
	dismissSourceUrl: (url: string) => void
	// what the ready attachments say
	attachmentContext: string
}

// Start only a new Skill at the highest available Findings option.
function initialFindingsLimit(topic?: TopicResponse, skill?: { isAdmin: boolean; isNewSkill: boolean }) {
	return (
		topic?.maxTopicFindings ??
		(!topic && skill?.isNewSkill && skill.isAdmin ? Math.max(...maxTopicFindingsOptions) : 10)
	)
}

/**
 * Seeds the Topic editor's fields from an existing Topic or new-Topic defaults.
 */
export function useTopicFields<Attachment>(
	topic: TopicResponse | undefined,
	isMakingTopicPublic?: boolean,
	skill?: { isAdmin: boolean; isNewSkill: boolean },
): TopicFields<Attachment> {
	// seed the editable identity, prompt, and schedule
	const [name, setName] = useState(topic?.name ?? "")
	const [prompt, setPrompt] = useState(topic?.prompt ?? "")
	const [tags, setTags] = useState(topic?.tags ?? [])
	const [frequency, setFrequency] = useState<Frequency>(toKnownFrequency(topic?.frequency ?? "weekly"))
	// a Topic still in UTC reads in the device's time zone, so a save stores that time zone
	const [deviceSchedule] = useState(() => toDeviceTimeZoneTopicFieldsSchedule(topic))
	const [scheduledTime, setScheduledTime] = useState(deviceSchedule?.scheduledTime ?? "09:00")
	const [scheduledDayOfWeek, setScheduledDayOfWeek] = useState<DayOfWeek>(
		toKnownDayOfWeek(deviceSchedule?.scheduledDayOfWeek ?? "monday"),
	)
	// save the inspection frequency only if the editor changes it. an inspection's week is its repository's
	const [scheduledFrequency, setScheduledFrequency] = useState<ScheduledInspectionFrequency>()
	const [scheduledWeekOfMonth, setScheduledWeekOfMonth] = useState<WeekOfMonth>(
		toKnownWeekOfMonth(topic?.inspectionRepository?.scheduledWeekOfMonth ?? topic?.scheduledWeekOfMonth),
	)
	// the schedule reads in the Topic's time zone, and a new Topic's in the device's. a changed schedule field saves in
	// the device's time zone, so the server keeps the Topic's time zone on a save that changes no schedule field
	const [deviceTimeZone] = useState(toDeviceTimeZone)
	const [scheduledTimeZone, setScheduledTimeZone] = useState(deviceSchedule?.scheduledTimeZone ?? deviceTimeZone)

	// an existing Topic's pause, which a changed schedule field turns off with the time zone set to the device's
	const [isSchedulePaused, setIsSchedulePaused] = useState(topic?.isSchedulePaused)
	function toDeviceTimeZoneSetter<Value>(setValue: (value: Value) => void): (value: Value) => void {
		return (value) => {
			setValue(value)
			setScheduledTimeZone(deviceTimeZone)
			setIsSchedulePaused((wasSchedulePaused) => (wasSchedulePaused === undefined ? undefined : false))
		}
	}
	// a new topic defaults to invite for sharing without showing up automatically in the popular section
	const [visibility, setVisibility] = useState<Visibility>(toStartingVisibility(topic, isMakingTopicPublic))
	const [maxTopicFindings, setMaxTopicFindings] = useState(initialFindingsLimit(topic, skill))
	// a new topic's podcast starts on
	const [isPodcastEnabled, setIsPodcastEnabled] = useState(topic?.podcast?.isEnabled ?? true)
	const [isPodcastCommentsEnabled, setIsPodcastCommentsEnabled] = useState(topic?.podcast?.isCommentsEnabled ?? true)
	// the email address invite pills to edit
	const [emailInvites, setEmailInvites] = useState(
		() => topic?.inviteEmails ?? topic?.invites.flatMap((invite) => (invite.email ? [invite.email] : [])) ?? [],
	)
	// the username invite pills to edit
	const [usernameInvites, setUsernameInvites] = useState<string[]>([])
	// the list of default sources that are on by key. a new topic starts with all of them on
	const [defaultSourceKeys, setDefaultSourceKeys] = useState(() => toDefaultSourceKeys(topic))
	// the kept and added source and attachment lists. a stored default source is included by the array above
	const [keptSources, setKeptSources] = useState(toCustomSources(topic?.sources ?? []))
	const [addedSources, setAddedSources] = useState<AddedSource[]>([])
	const [keptAttachments, setKeptAttachments] = useState(topic?.attachments ?? [])
	const [pendingFiles, setPendingFiles] = useState<Attachment[]>([])

	// the urls this edit will not turn into Sources
	const [dismissedSourceUrls, setDismissedSourceUrls] = useState<string[]>(() =>
		toPossibleSourceUrls(topic?.prompt ?? "", topic?.sources ?? [], []),
	)

	// a url written in the prompt becomes a Source on save unless it is dismissed here first
	const promptSourceUrls = toPossibleSourceUrls(prompt, keptSources, addedSources).filter(
		(url) => !dismissedSourceUrls.includes(url),
	)

	// only attachments that have finished processing have a context to read
	const attachmentContext = keptAttachments
		.filter((attachment) => attachment.status === "ready" && attachment.context)
		.map((attachment) => attachment.context)
		.join("\n\n")
		.slice(0, MAX_ATTACHMENT_CONTEXT_CHARS)

	const packageFields = usePackageField(topic, visibility, skill)
	return {
		...packageFields,
		name,
		setName,
		prompt,
		setPrompt,
		tags,
		setTags,
		frequency,
		setFrequency: toDeviceTimeZoneSetter(setFrequency),
		scheduledTime,
		setScheduledTime: toDeviceTimeZoneSetter(setScheduledTime),
		scheduledDayOfWeek,
		setScheduledDayOfWeek: toDeviceTimeZoneSetter(setScheduledDayOfWeek),
		scheduledFrequency,
		// an editor, whose repository line names the weekly allowance, may change an inspection Topic's frequency
		setScheduledFrequency:
			topic?.inspectionRepository?.canScheduleWeekly !== undefined
				? toDeviceTimeZoneSetter(setScheduledFrequency)
				: undefined,
		scheduledWeekOfMonth,
		setScheduledWeekOfMonth: toDeviceTimeZoneSetter(setScheduledWeekOfMonth),
		scheduledTimeZone,
		deviceTimeZone,
		useDeviceTimeZone: () => setScheduledTimeZone(deviceTimeZone),
		isSchedulePaused,
		setIsSchedulePaused,
		loadedIsSchedulePaused: topic?.isSchedulePaused,
		visibility: editorVisibility(topic, visibility, packageFields.isSkillPublic),
		setVisibility,
		maxTopicFindings,
		setMaxTopicFindings,
		isPodcastEnabled,
		setIsPodcastEnabled,
		isPodcastCommentsEnabled,
		setIsPodcastCommentsEnabled,
		emailInvites,
		setEmailInvites,
		usernameInvites,
		setUsernameInvites,
		defaultSourceKeys,
		setDefaultSourceKeys,
		keptSources,
		setKeptSources,
		addedSources,
		setAddedSources,
		keptAttachments,
		setKeptAttachments,
		pendingFiles,
		setPendingFiles,
		promptSourceUrls,
		dismissSourceUrl: (url: string) => setDismissedSourceUrls([...dismissedSourceUrls, url]),
		attachmentContext,
	}
}

/**
 * Builds the Topic save payload from editable fields, invitations, and Sources.
 */
export function toUpdateTopicPayload<Attachment>(fields: TopicFields<Attachment>): UpdateTopicPayload {
	// every default source that is on is staged as its own row, and every selected one is built by its option
	const defaultSources = DEFAULT_SOURCES.filter((defaultSource) => fields.defaultSourceKeys.includes(defaultSource.key))
	const stagedDefaultSources = defaultSources.map((defaultSource) => ({
		sourceKind: defaultSource.sourceKind,
		config: defaultSource.toConfig(),
	}))
	const stagedCustomSources = fields.addedSources.flatMap((addedSource) => {
		const sourceOption = toCustomSourceOption(addedSource.optionKey)
		const sourceConfig = sourceOption?.toConfig(addedSource.value)
		if (!sourceOption || !sourceConfig) {
			return []
		}

		// a resolved display name is added to the source config
		const isNamedSource = sourceOption.sourceKind === "podcast" || sourceOption.sourceKind === "youtube"
		return [
			{
				sourceKind: sourceOption.sourceKind,
				config: addedSource.name && isNamedSource ? { ...sourceConfig, name: addedSource.name } : sourceConfig,
			},
		]
	})

	// Send only deliberate assignment changes from the manual form.
	const packageField = fields.packageField
	const packageName = packageField ? toPackageFieldName(packageField.registry, packageField.name) : ""
	const hasPackageChange =
		packageField &&
		(packageName !== packageField.previous ||
			(!!packageName && packageField.registry !== packageField.previousRegistry) ||
			(packageField.required && !packageName))
	// Reserve null for an explicit removal from an existing Topic.
	return {
		...(hasPackageChange
			? {
					packageSkill:
						packageName || packageField.required ? { registry: packageField.registry, name: packageName } : null,
					expectedSkillVersion: packageField.version,
				}
			: {}),
		name: fields.name,
		prompt: fields.prompt,
		tags: fields.tags,
		frequency: fields.frequency,
		scheduledTime: fields.scheduledTime,
		scheduledDayOfWeek: fields.scheduledDayOfWeek,
		scheduledWeekOfMonth: fields.scheduledWeekOfMonth,
		scheduledTimeZone: fields.scheduledTimeZone,
		...(fields.scheduledFrequency ? { scheduledFrequency: fields.scheduledFrequency } : {}),
		...(fields.isSchedulePaused !== undefined && fields.isSchedulePaused !== fields.loadedIsSchedulePaused
			? { isSchedulePaused: fields.isSchedulePaused }
			: {}),
		visibility: fields.visibility,
		maxTopicFindings: fields.maxTopicFindings,
		inviteEmails: fields.visibility !== "private" ? fields.emailInvites : [],
		// the urls still showing under the prompt save as Sources along with the ones added from the sources section
		sources: [
			...stagedDefaultSources,
			...fields.keptSources.map((source) => ({ id: source.id })),
			...stagedCustomSources,
			...fields.promptSourceUrls.map((url) => ({ sourceKind: "url" as const, config: { url } })),
		],
	}
}

// a Topic's schedule read in the device's time zone if it is still in UTC or names no time zone, or none for a new
// Topic
function toDeviceTimeZoneTopicFieldsSchedule(topic: TopicResponse | undefined) {
	if (!topic) {
		return undefined
	}
	const inspectionFrequency = toInspectionScheduledSlotFrequency(topic.inspectionRepository?.frequency)
	return toDeviceTimeZoneTopicSchedule(topic, topic.inspectionKind ? inspectionFrequency : topic.frequency)
}

// the visibility the modal opens on. the Share menu asks for public, and everything else opens on the topic's own
function toStartingVisibility(topic: TopicResponse | undefined, isMakingTopicPublic?: boolean): Visibility {
	if (isMakingTopicPublic && !topic?.inspectionRepository?.isPrivateRepository) {
		return "public"
	}
	return topic?.visibility ?? "invite"
}

// which default sources a topic has on. a new topic starts with each one of them
function toDefaultSourceKeys(topic?: TopicResponse): string[] {
	if (!topic) {
		return DEFAULT_SOURCES.map((defaultSource) => defaultSource.key)
	}

	// a stored source is a default one when it matches an entry, two stored sources can match the same entry
	return [...new Set(topic.sources.flatMap((source) => toDefaultSource(source.sourceKind)?.key ?? []))]
}

// the topic's sources that are not default ones
function toCustomSources(sources: TopicResponse["sources"]): TopicResponse["sources"] {
	return sources.filter((source) => !toDefaultSource(source.sourceKind))
}

function usePackageField(
	topic: TopicResponse | undefined,
	visibility: Visibility,
	skill?: { isAdmin: boolean; isNewSkill: boolean },
): Pick<TopicFields<unknown>, "packageField" | "isSkillPublic"> {
	// Keep explicit clears distinct from saves by editors who cannot manage the mark.
	const [registry, setRegistry] = useState<SkillRegistry>(topic?.packageSkill?.registry ?? "npm")
	const [packageName, setPackageName] = useState(topic?.packageSkill?.name ?? "")
	const [savedPackage, setSavedPackage] = useState({
		registry: topic?.packageSkill?.registry ?? "npm",
		name: topic?.packageSkill?.name ?? "",
		version: topic?.skillVersion ?? 0,
	})
	const isNewSkill = !!skill?.isNewSkill && !topic
	const isPackageEditable =
		skill?.isAdmin &&
		(isNewSkill ||
			(topic?.canEdit && !topic.inspectionKind && topic.visibility === "public" && visibility === "public"))
	const isSkillPublic = isNewSkill || !!savedPackage.name || !!(isPackageEditable && packageName.trim())
	return {
		isSkillPublic,
		packageField: isPackageEditable
			? {
					registry,
					previousRegistry: savedPackage.registry,
					setRegistry(value) {
						const nextRegistry = enabledSkillRegistries.find((enabledRegistry) => enabledRegistry === value)
						if (nextRegistry) {
							setRegistry(nextRegistry)
						}
					},
					name: packageName,
					setName: setPackageName,
					previous: savedPackage.name,
					version: savedPackage.version,
					required: isNewSkill,
					markSaved: () =>
						setSavedPackage({
							registry,
							name: toPackageFieldName(registry, packageName),
							version: savedPackage.version + 1,
						}),
				}
			: undefined,
	}
}

function editorVisibility(topic: TopicResponse | undefined, visibility: Visibility, locked?: boolean): Visibility {
	if (topic?.inspectionRepository?.isVisibilityLocked) {
		return "private"
	}
	return locked ? "public" : visibility
}

// Keep invalid edits for field validation and compare valid aliases by registry identity.
function toPackageFieldName(registry: SkillRegistry, name: string) {
	const parsedPackage = packageSkill.safeParse({ registry, name })
	return parsedPackage.success ? canonicalSkillPackage(parsedPackage.data).name : name.trim()
}
