import { authClient } from "@carlnotes/client/authClient"
import { isAdminRole, maxTopicFindingsOptions } from "@carlnotes/contracts/enums"
import { skillLanguageOptions } from "@carlnotes/contracts/packageSkills"
import type { TopicPodcast } from "@carlnotes/contracts/podcast"
import { FULL_PODCAST_EPISODE_MINUTES, SHORT_PODCAST_EPISODE_MINUTES } from "@carlnotes/contracts/podcastEpisodes"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { InspectionWorkspacesSection } from "@carlnotes/core/components/InspectionWorkspacesSection"
import {
	type InspectionWorkspaceRequests,
	useInspectionWorkspaces,
} from "@carlnotes/core/hooks/useInspectionWorkspaces"
import { isInspectionTopic, toEditTopicTitle } from "@carlnotes/core/lib/inspectionTopicPage"
import { toSchedulePauseLabel } from "@carlnotes/core/lib/scanCalendarCopy"
import { PODCAST_COMMENTS_LABEL } from "@carlnotes/core/lib/socialLabels"
import { TOPIC_IMAGE_LABEL, toTopicImageEditorKey } from "@carlnotes/core/lib/topicImageEditor"
import { cn } from "@carlnotes/nightshift/classNames"
import { useNavigate } from "@tanstack/react-router"
import { useId, useRef, useState } from "react"
import { toast } from "sonner"
import { AnchorLink } from "@/components/common/AnchorLink"
import { FieldLabel } from "@/components/common/FieldLabel"
import { LabeledSwitch } from "@/components/common/LabeledSwitch"
import { InspectionScheduleField } from "@/components/inspection/InspectionScheduleField"
import { NEW_INSPECTION_DIALOG_ELEMENTS } from "@/components/inspection/NewInspectionDialog"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/components/primitives/dialog"
import { Input } from "@/components/primitives/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { Switch } from "@/components/primitives/switch"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { useTopicFeedReader } from "@/providers/TopicFeedProvider"
import {
	hasDailySlotLeft,
	PromptSourceUrls,
	ScheduleFields,
	SourceLimitNote,
	TopicSharingFields,
} from "./EditTopicFields"
import { MISSING_FIELD_NOTES, saveTopic, showSaveError } from "./saveTopic"
import { TagPicker } from "./TagPicker"
import { stageFiles, TopicAttachmentEditor } from "./TopicAttachmentEditor"
import { TopicImageEditor } from "./TopicImageEditor"
import { TopicPromptComposer } from "./TopicPromptComposer"
import { TopicSourceEditor } from "./TopicSourceEditor"
import { useTopicTeamChoice } from "./TopicTeamSelect"
import { useTopicFields } from "./useTopicFields"
import { VisibilitySelect } from "./VisibilitySelect"

/**
 * The edit topic modal for editing or creating a new topic. An inspection Topic's form holds its name, tags, schedule,
 * visibility, Team, image, and workspaces alone, because its inspection sets the rest.
 */
export function EditTopicModal({
	topic,
	workspaceRequests,
	isMakingTopicPublic,
	initialTeam,
	isNewSkill = false,
	onClose,
	onTopicSaved,
	onTopicImageChanged,
}: {
	workspaceRequests?: InspectionWorkspaceRequests
	topic?: TopicResponse
	// opens with public already selected, staged like any other edit. nothing changes until the owner saves
	isMakingTopicPublic?: boolean
	// the team a new topic starts with, when opened from the team page.
	isNewSkill?: boolean
	initialTeam?: { teamId: string; name: string }
	onClose: () => void
	onTopicSaved: (topicId: string, topicName: string) => Promise<void>
	// called once each new image is in place
	onTopicImageChanged?: () => void
}) {
	// the title input ref to focus it on open
	const titleInputRef = useRef<HTMLInputElement>(null)
	// the ids that tie each field label to its field
	const titleInputId = useId()
	const promptInputId = useId()
	const maxTopicFindingsSelectId = useId()
	const commentsSwitchId = useId()
	const podcastSwitchId = useId()
	// sends the user to the plans page when a daily schedule is at the plan's limit
	const navigate = useNavigate()
	// every tag across the loaded feed seeds the tag picker, and the topicFeed has the daily slots left
	const { knownTags, topicFeed } = useTopicFeedReader()
	// the editable fields and the topic's team
	const { data: editorSession } = authClient().useSession()
	const fields = useTopicFields(topic, isMakingTopicPublic, {
		isAdmin: isAdminRole(editorSession?.user.role),
		isNewSkill,
	})
	const topicTeam = useTopicTeamChoice(topic, initialTeam)
	const isInspection = isInspectionTopic(topic)
	const workspaces = useInspectionWorkspaces({
		requests: workspaceRequests,
		topicId: topic?.id,
		inspectionKind: topic?.inspectionKind,
		isEnabled: isInspection,
	})
	const [isSaving, setIsSaving] = useState(false)
	// the id a failed Save already created, which the retry updates
	const createdTopicIdRef = useRef<string | null>(null)

	// the required field the last save click found empty. the mark clears as soon as it is filled
	const [missingField, setMissingField] = useState<"name" | "prompt" | null>(null)
	const promptFieldRef = useRef<HTMLDivElement>(null)

	// the first required field still empty, in the order the form shows them
	const toMissingRequiredField = (): "name" | "prompt" | null => {
		if (!fields.name.trim()) {
			return "name"
		}
		if (!(isInspection || fields.prompt.trim())) {
			return "prompt"
		}
		return null
	}

	// save the topic, then tell the page that opened this modal to reload behind it
	const handleSaveTopic = async (): Promise<void> => {
		// a missing required field stops the save. the screen scrolls to it and a toast names it
		const missingRequiredField = toMissingRequiredField()
		if (missingRequiredField) {
			setMissingField(missingRequiredField)
			const fieldTargets = { name: titleInputRef.current, prompt: promptFieldRef.current }
			fieldTargets[missingRequiredField]?.scrollIntoView({ behavior: "smooth", block: "center" })
			toast.error(MISSING_FIELD_NOTES[missingRequiredField])
			return
		}
		setMissingField(null)
		setIsSaving(true)
		try {
			// an inspection Topic's changed workspaces first, where a refusal shows under the table and stops the save
			if (!(await workspaces.savePick())) {
				return
			}
			const topicName = fields.name
			const topicId = await saveTopic({ topic, createdTopicId: createdTopicIdRef, fields, topicTeam })
			await onTopicSaved(topicId, topicName)
		} catch (error) {
			// surface an error as a toast. the modal stays open so a failed upload retries on the next Save
			console.error("topic save failed", error)
			showSaveError(error, navigate)
		} finally {
			setIsSaving(false)
		}
	}

	// use the dialog's autofocus to focus the title input when the modal opens
	const handleOpenAutoFocus = (event: Event): void => {
		event.preventDefault()
		titleInputRef.current?.focus()
	}

	return (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			{/* min-w-0 on each grid field lets a long url or filename truncate instead of widening the modal */}
			<DialogContent aria-describedby={undefined} onOpenAutoFocus={handleOpenAutoFocus} className="[&>*]:min-w-0">
				<DialogTitle>{isNewSkill ? "New skill" : toEditTopicTitle(topic)}</DialogTitle>

				{/* title */}
				<div>
					<FieldLabel htmlFor={titleInputId} isRequired>
						Title
					</FieldLabel>
					<Input
						id={titleInputId}
						ref={titleInputRef}
						aria-required
						value={fields.name}
						onChange={(event) => fields.setName(event.target.value)}
						className={cn(missingField === "name" && !fields.name.trim() && "border-destructive")}
					/>
				</div>

				{fields.packageField && (
					<div className="flex flex-wrap gap-3">
						<div className="min-w-36 flex-1">
							<FieldLabel htmlFor={`${titleInputId}-language`}>Language</FieldLabel>
							<Select value={fields.packageField.registry} onValueChange={fields.packageField.setRegistry}>
								<SelectTrigger className="w-full" id={`${titleInputId}-language`}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{skillLanguageOptions.map((option) => (
										<SelectItem key={option.value} value={option.value}>
											{option.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div className="min-w-40 flex-1">
							<FieldLabel htmlFor={`${titleInputId}-package`} isRequired={fields.packageField.required}>
								Package
							</FieldLabel>
							<Input
								id={`${titleInputId}-package`}
								value={fields.packageField.name}
								aria-required={fields.packageField.required}
								autoCapitalize="none"
								autoCorrect="off"
								maxLength={240}
								onChange={(event) => fields.packageField?.setName(event.target.value)}
							/>
						</div>
					</div>
				)}
				{/* the topic prompt: pasting, dropping, or selecting a file here stages it as an attachment.
				    a url written here becomes a Source that the PromptSourceUrls component can be used to remove.
				    an inspection Topic's prompt is its inspection's */}
				<div
					hidden={isInspection}
					ref={promptFieldRef}
					className={cn(missingField === "prompt" && !fields.prompt.trim() && "rounded-md ring-1 ring-destructive")}
				>
					<FieldLabel htmlFor={promptInputId} isRequired>
						{"Carl's Prompt"}
					</FieldLabel>
					<TopicPromptComposer
						promptInputId={promptInputId}
						prompt={fields.prompt}
						topicName={fields.name}
						pendingFiles={fields.pendingFiles}
						onPromptChange={fields.setPrompt}
						onAddFiles={(files) => stageFiles(fields.pendingFiles, files, fields.setPendingFiles)}
						onRemoveFile={(file) => fields.setPendingFiles(fields.pendingFiles.filter((pending) => pending !== file))}
					/>
					<PromptSourceUrls urls={fields.promptSourceUrls} onDismiss={fields.dismissSourceUrl} />
				</div>

				{/* tags pill editor */}
				<div>
					<FieldLabel>Tags</FieldLabel>
					<TagPicker tags={fields.tags} knownTags={knownTags} canCreate onTagsChange={fields.setTags} />
				</div>

				<TopicScheduleFields
					topic={topic}
					fields={fields}
					isInspection={isInspection}
					dailyTopicsRemaining={topicFeed?.dailyTopicsRemaining}
					dailyTopicLimit={topicFeed?.dailyTopicLimit}
				/>

				{/* max findings and visibility side by side. an inspection Topic has its visibility alone */}
				{!topic?.inspectionRepository?.isVisibilityLocked && (
					<div className={isInspection || fields.isSkillPublic ? undefined : "grid grid-cols-2 gap-3"}>
						<div hidden={isInspection}>
							<FieldLabel htmlFor={maxTopicFindingsSelectId}>Max findings</FieldLabel>
							<Select
								value={String(fields.maxTopicFindings)}
								onValueChange={(value) => fields.setMaxTopicFindings(Number(value))}
							>
								<SelectTrigger id={maxTopicFindingsSelectId} className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{maxTopicFindingsOptions.map((maxTopicFindingsOption) => (
										<SelectItem key={maxTopicFindingsOption} value={String(maxTopicFindingsOption)}>
											{`Carl's top ${maxTopicFindingsOption}`}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						{!fields.isSkillPublic && (
							<VisibilitySelect
								isInspection={isInspection}
								isPrivateRepository={topic?.inspectionRepository?.isPrivateRepository}
								visibility={fields.visibility}
								onChange={fields.setVisibility}
							/>
						)}
					</div>
				)}

				{/* topic team and invite section. both are hidden for a private topic. */}
				{fields.visibility !== "private" && (
					<TopicSharingFields
						teamField={topicTeam}
						emailInvites={fields.emailInvites}
						onEmailInvitesChange={fields.setEmailInvites}
						usernameInvites={fields.usernameInvites}
						onUsernameInvitesChange={fields.setUsernameInvites}
						topic={topic ? { id: topic.id, name: fields.name } : undefined}
					/>
				)}

				{/* topic sources: kept rows, added rows, and the topic source selector */}
				<div hidden={isInspection}>
					<div className="flex items-baseline gap-2">
						<FieldLabel>Sources</FieldLabel>
						<SourceLimitNote />
					</div>
					<TopicSourceEditor fields={fields} />
				</div>

				{/* attachments: kept attachments, staged uploads and urls, and the add attachment buttons */}
				<div hidden={isInspection}>
					<FieldLabel>Attachments</FieldLabel>
					<TopicAttachmentEditor
						keptAttachments={fields.keptAttachments}
						pendingFiles={fields.pendingFiles}
						onKeptChange={fields.setKeptAttachments}
						onPendingChange={fields.setPendingFiles}
					/>
				</div>

				{/* the image block, for a saved topic. its changes save on their own */}
				{topic && (
					<div>
						<FieldLabel>{TOPIC_IMAGE_LABEL}</FieldLabel>
						<TopicImageEditor
							key={toTopicImageEditorKey(topic)}
							editableImage={{ kind: "topic", ...topic }}
							onImageChanged={onTopicImageChanged}
						/>
					</div>
				)}

				{/* the podcast switch, for a saved topic that has a podcast. an inspection Topic's podcast is always on */}
				{topic?.podcast && !isInspection && (
					<div>
						<FieldLabel htmlFor={podcastSwitchId}>Podcast</FieldLabel>
						<PodcastSwitch
							podcastSwitchId={podcastSwitchId}
							topicPodcast={topic.podcast}
							isPodcastEnabled={fields.isPodcastEnabled}
							isTopicOwner={topic.isTopicOwner}
							onPodcastChange={fields.setIsPodcastEnabled}
						/>
						{/* the owner's switch for comments in the topic's podcast episodes */}
						{fields.isPodcastEnabled && (
							<div className="mt-3 flex items-center justify-between gap-3">
								<label htmlFor={commentsSwitchId} className="text-muted-foreground">
									{PODCAST_COMMENTS_LABEL}
								</label>
								<Switch
									id={commentsSwitchId}
									checked={fields.isPodcastCommentsEnabled}
									disabled={!topic.isTopicOwner}
									onCheckedChange={fields.setIsPodcastCommentsEnabled}
									className="h-7.5 w-13 [&>span]:size-6"
								/>
							</div>
						)}
					</div>
				)}

				{/* an inspection Topic's workspaces, saved with the form */}
				{isInspection && (
					<div className="flex flex-col gap-3">
						<InspectionWorkspacesSection
							workspaces={workspaces}
							isDisabled={isSaving}
							elements={NEW_INSPECTION_DIALOG_ELEMENTS}
						/>
					</div>
				)}

				{/* the footer actions */}
				<DialogFooter>
					<Button variant="outline" onClick={onClose} disabled={isSaving}>
						Cancel
					</Button>
					{/* the save stays clickable. a click with a required field empty scrolls to it and names it */}
					<Button onClick={handleSaveTopic} disabled={isSaving || workspaces.isPickBlocked}>
						Save
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

// the switch's id for its field label, the topic's podcast, whether the switch is on, whether the user owns the topic,
// and the switch's change callback
type PodcastSwitchProps = {
	podcastSwitchId: string
	topicPodcast: TopicPodcast
	isPodcastEnabled: boolean
	isTopicOwner: boolean
	onPodcastChange: (isPodcastEnabled: boolean) => void
}

/**
 * The podcast switch, with the free plan's short episode and the owner's plans link if the topic lacks full episodes.
 */
export function PodcastSwitch({
	podcastSwitchId,
	topicPodcast,
	isPodcastEnabled,
	isTopicOwner,
	onPodcastChange,
}: PodcastSwitchProps) {
	return (
		<div className="flex items-center justify-between gap-3">
			<div className="flex flex-col gap-0.5">
				{/* whether the podcast is on */}
				<span className="text-muted-foreground">
					{isPodcastEnabled ? "Coffee Break episode after every brew" : "Coffee Break is off"}
				</span>
				{/* the free plan's short podcast episode, and the owner's link to the plans page */}
				{!topicPodcast.hasFullPodcastEpisodes && (
					<span className="text-muted-foreground text-xs">
						{`The free plan keeps each topic's latest ${SHORT_PODCAST_EPISODE_MINUTES}-minute podcast episode`}
					</span>
				)}
				{!topicPodcast.hasFullPodcastEpisodes && isTopicOwner && (
					<AnchorLink href="/plans" className={cn(STANDALONE_LINK_CLASS, "text-xs")}>
						{`Upgrade for ${FULL_PODCAST_EPISODE_MINUTES}-minute podcast episodes, every one kept`}
					</AnchorLink>
				)}
			</div>
			{/* the switch */}
			<Switch
				id={podcastSwitchId}
				checked={isPodcastEnabled}
				onCheckedChange={onPodcastChange}
				className="h-7.5 w-13 [&>span]:size-6"
			/>
		</div>
	)
}

/**
 * Shows a Topic's schedule fields, muted while paused, with an existing Topic's Pause at the right end of their row if
 * it fits.
 */
function TopicScheduleFields({
	topic,
	fields,
	isInspection,
	dailyTopicsRemaining,
	dailyTopicLimit,
}: {
	topic: TopicResponse | undefined
	fields: ReturnType<typeof useTopicFields>
	isInspection: boolean
	dailyTopicsRemaining?: number
	dailyTopicLimit?: number
}) {
	// an existing Topic's Pause, and the zone line both schedules show
	const pauseSwitch = fields.isSchedulePaused !== undefined && (
		<LabeledSwitch
			label={toSchedulePauseLabel(fields.isSchedulePaused)}
			isChecked={fields.isSchedulePaused}
			onChange={fields.setIsSchedulePaused}
		/>
	)
	const timeZoneLine = {
		scheduledTimeZone: fields.scheduledTimeZone,
		deviceTimeZone: fields.deviceTimeZone,
		onUseDeviceTimeZone: fields.useDeviceTimeZone,
	}

	// an inspection Topic's schedule, or a Topic's scan frequency, its scheduled time, the week (monthly only), the day
	// (weekly and monthly), and the zone line
	if (isInspection) {
		return (
			<InspectionScheduleField
				frequency={fields.scheduledFrequency ?? topic?.inspectionRepository?.frequency}
				onFrequencyChange={fields.setScheduledFrequency}
				canScheduleWeekly={topic?.inspectionRepository?.canScheduleWeekly}
				canStartOnPush={topic?.inspectionRepository?.canStartOnPush}
				scheduledTime={fields.scheduledTime}
				scheduledDayOfWeek={fields.scheduledDayOfWeek}
				onScheduledTimeChange={fields.setScheduledTime}
				onScheduledDayOfWeekChange={fields.setScheduledDayOfWeek}
				scheduledWeekOfMonth={fields.scheduledWeekOfMonth}
				onScheduledWeekOfMonthChange={fields.setScheduledWeekOfMonth}
				timeZoneLine={timeZoneLine}
				isPaused={fields.isSchedulePaused}
				pauseSwitch={pauseSwitch}
			/>
		)
	}
	return (
		<ScheduleFields
			frequency={fields.frequency}
			onFrequencyChange={fields.setFrequency}
			hasDailySlot={hasDailySlotLeft(dailyTopicsRemaining, topic?.frequency)}
			dailyTopicsRemaining={dailyTopicsRemaining}
			dailyTopicLimit={dailyTopicLimit}
			scheduledTime={fields.scheduledTime}
			onScheduledTimeChange={fields.setScheduledTime}
			scheduledDayOfWeek={fields.scheduledDayOfWeek}
			onScheduledDayOfWeekChange={fields.setScheduledDayOfWeek}
			scheduledWeekOfMonth={fields.scheduledWeekOfMonth}
			onScheduledWeekOfMonthChange={fields.setScheduledWeekOfMonth}
			timeZoneLine={timeZoneLine}
			isPaused={fields.isSchedulePaused}
			pauseSwitch={pauseSwitch}
		/>
	)
}
