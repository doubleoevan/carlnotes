import { showClientError } from "@carlnotes/client/apiClient"
import { authClient } from "@carlnotes/client/authClient"
import { DailyTopicLimitError, sendCreateTopicInvite, sendUserInvite } from "@carlnotes/client/topicClient"
import { isAdminRole, maxTopicFindingsOptions } from "@carlnotes/contracts/enums"
import { skillLanguageOptions } from "@carlnotes/contracts/packageSkills"
import { PURCHASE_COPY } from "@carlnotes/contracts/plans"
import { FULL_PODCAST_EPISODE_MINUTES, SHORT_PODCAST_EPISODE_MINUTES } from "@carlnotes/contracts/podcastEpisodes"
import { toInvitePath } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import { updateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { MAX_TOPIC_SOURCES, TOPIC_NAME_CHARS, type TopicResponse } from "@carlnotes/contracts/topics"
import { InspectionWorkspacesSection } from "@carlnotes/core/components/InspectionWorkspacesSection"
import {
	type InspectionWorkspaceRequests,
	type InspectionWorkspaces,
	useInspectionWorkspaces,
} from "@carlnotes/core/hooks/useInspectionWorkspaces"
import { toUpdateTopicPayload, useTopicFields } from "@carlnotes/core/hooks/useTopicFields"
import { useTopicTeamChoice } from "@carlnotes/core/hooks/useTopicTeamChoice"
import { isInspectionTopic, toEditTopicTitle } from "@carlnotes/core/lib/inspectionTopicPage"
import { DAILY_TOPIC_LIMIT_HINTS, MISSING_FIELD_NOTES, saveTopic } from "@carlnotes/core/lib/saveTopic"
import { toSchedulePauseLabel } from "@carlnotes/core/lib/scanCalendarCopy"
import { PODCAST_COMMENTS_LABEL } from "@carlnotes/core/lib/socialLabels"
import { TOPIC_IMAGE_LABEL, toTopicImageEditorKey } from "@carlnotes/core/lib/topicImageEditor"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { Link, X } from "lucide-react-native"
import { useRef, useState } from "react"
import { Share, View } from "react-native"
import { PlansLink } from "@/components/account/PlansLink"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { LabeledSwitch } from "@/components/common/LabeledSwitch"
import { deletePickedFile } from "@/components/common/pickedFileCache"
import { Sheet } from "@/components/common/Sheet"
import { InspectionScheduleField } from "@/components/inspection/InspectionScheduleField"
import { NEW_INSPECTION_DIALOG_ELEMENTS } from "@/components/inspection/NewInspectionDialog"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { usePageMutation } from "@/hooks/usePageMutation"
import { useTopicFeed } from "@/providers/TopicFeedProvider"
import { PromptSourceUrls, ScheduleFields, TopicSharingFields } from "./EditTopicFields"
import { TagPicker } from "./TagPicker"
import {
	TopicAttachButton,
	TopicAttachmentEditor,
	type TopicAttachmentFile,
	uploadTopicAttachment,
	useTopicAttachmentCleanup,
} from "./TopicAttachmentEditor"
import { TopicImageEditor } from "./TopicImageEditor"
import { TopicSourceEditor } from "./TopicSourceEditor"
import { VisibilitySelect } from "./VisibilitySelect"

/**
 * Uses the web Topic draft, team selection, Source editor, and save pipeline in a native sheet. An inspection Topic
 * shows only its title, tags, schedule, visibility, followers, image, and workspaces, because its inspection sets the
 * rest.
 */
export function EditTopicModal({
	topic,
	workspaceRequests,
	initialTeam,
	isNewSkill = false,
	isMakingTopicPublic,
	onClose,
	onTopicSaved,
	onTopicImageChanged,
}: {
	workspaceRequests?: InspectionWorkspaceRequests
	topic?: TopicResponse
	isNewSkill?: boolean
	initialTeam?: { teamId: string; name: string }
	isMakingTopicPublic?: boolean
	onClose: () => void
	onTopicSaved: (topicId: string, topicName: string) => void | Promise<void>
	// the screen behind the editor reloads after an image change, which saves on its own
	onTopicImageChanged?: () => void
}) {
	const { data: editorSession } = authClient().useSession()
	const fields = useTopicFields<TopicAttachmentFile>(topic, isMakingTopicPublic, {
		isAdmin: isAdminRole(editorSession?.user.role),
		isNewSkill,
	})
	const topicTeam = useTopicTeamChoice(topic, initialTeam)
	const createdTopicId = useRef<string | null>(null)
	const { knownTags, topicFeed } = useTopicFeed()
	const mutation = usePageMutation()
	useTopicAttachmentCleanup(fields.pendingFiles)
	const isInspection = isInspectionTopic(topic)
	const workspaces = useInspectionWorkspaces({
		requests: workspaceRequests,
		topicId: topic?.id,
		inspectionKind: topic?.inspectionKind,
		isEnabled: isInspection,
	})

	// the podcast field's upgrade link and the daily topic limit's plans link where the store sells the user a plan
	const { canPurchase } = usePurchaseOffers()
	const [isDailyTopicLimited, setIsDailyTopicLimited] = useState(false)
	async function handleSave(): Promise<void> {
		setIsDailyTopicLimited(false)
		if (!fields.name.trim()) {
			throw new Error(MISSING_FIELD_NOTES.name)
		}
		if (!(isInspection || fields.prompt.trim())) {
			throw new Error(MISSING_FIELD_NOTES.prompt)
		}
		const parsed = updateTopicPayload.safeParse(toUpdateTopicPayload(fields))
		if (!parsed.success) {
			throw new Error(parsed.error.issues[0]?.message ?? "Check the topic fields.")
		}

		// an inspection Topic's changed workspaces first, where a refusal shows under the table and stops the save
		if (!(await workspaces.savePick())) {
			return
		}
		const topicId = await saveTopic({
			topic,
			createdTopicId,
			fields,
			topicTeam,
			// upload the file, then delete its copy
			uploadAttachment: async (id, file) => {
				await uploadTopicAttachment(id, file)
				deletePickedFile(file)
			},
			onWarning: showClientError,
			sendUsernameInvites: async (id, usernames) => {
				for (const username of usernames) {
					const rejection = await sendUserInvite({ topicId: id }, { username })
					if (rejection) {
						showClientError(`The invite to @${username} didn't go through.`)
					}
				}
			},
		}).catch((error: unknown) => {
			// a daily topic limit adds the way past it, as the web's toast does, naming a bigger plan only if one is sold
			if (error instanceof DailyTopicLimitError) {
				setIsDailyTopicLimited(true)
				const dailyTopicLimitHint = canPurchase ? DAILY_TOPIC_LIMIT_HINTS.purchase : DAILY_TOPIC_LIMIT_HINTS.gated
				throw new Error(`${error.message} ${dailyTopicLimitHint}`)
			}
			throw error
		})
		await onTopicSaved(topicId, fields.name)
		onClose()
	}
	return (
		<Sheet title={isNewSkill ? "New skill" : toEditTopicTitle(topic)} onClose={onClose}>
			<View className="gap-4">
				{/* the same field order as the browser editor. an inspection Topic hides what its inspection sets */}
				<SessionTextInput
					label="Title"
					value={fields.name}
					onChangeText={fields.setName}
					maxLength={TOPIC_NAME_CHARS}
				/>
				{fields.packageField && (
					<View className="flex-row flex-wrap gap-3">
						<View className="min-w-36 flex-1 gap-2">
							<Text className="text-sm font-medium">Language</Text>
							<ChoiceSelect
								label="Language"
								value={fields.packageField.registry}
								options={skillLanguageOptions}
								onChange={fields.packageField.setRegistry}
							/>
						</View>
						<View className="min-w-40 flex-1">
							<SessionTextInput
								label="Package"
								value={fields.packageField.name}
								maxLength={240}
								autoCapitalize="none"
								autoCorrect={false}
								onChangeText={fields.packageField.setName}
							/>
						</View>
					</View>
				)}
				{!isInspection && (
					<View className="gap-2">
						<SessionTextInput
							label="Carl's Prompt"
							multiline
							className="min-h-28"
							value={fields.prompt}
							onChangeText={fields.setPrompt}
							placeholder={`Describe your topic.\n${fields.name.trim() || "You know the one."}`}
						/>
						<View className="flex-row items-center justify-between">
							<TopicAttachButton fields={fields} variant="icon" />
							{fields.prompt !== "" && (
								<Button
									variant="ghost"
									size="icon"
									accessibilityLabel="Clear prompt"
									onPress={() => fields.setPrompt("")}
								>
									<Icon as={X} className="size-4" />
								</Button>
							)}
						</View>
						<PromptSourceUrls urls={fields.promptSourceUrls} onDismiss={fields.dismissSourceUrl} />
					</View>
				)}
				<TagPicker tags={fields.tags} knownTags={knownTags} onTagsChange={fields.setTags} />
				<TopicScheduleFields
					topic={topic}
					fields={fields}
					isInspection={isInspection}
					dailyTopicsRemaining={topicFeed?.dailyTopicsRemaining}
					dailyTopicLimit={topicFeed?.dailyTopicLimit}
				/>
				<TopicVisibilityFields
					fields={fields}
					isInspection={isInspection}
					isPrivateRepository={topic?.inspectionRepository?.isPrivateRepository}
					isVisibilityLocked={topic?.inspectionRepository?.isVisibilityLocked}
				/>
				{fields.visibility !== "private" && (
					<TopicSharingFields
						teamField={topicTeam}
						emailInvites={fields.emailInvites}
						usernameInvites={fields.usernameInvites}
						onEmailInvitesChange={fields.setEmailInvites}
						onUsernameInvitesChange={fields.setUsernameInvites}
						inviteLink={
							topic && (
								<Button
									variant="outline"
									accessibilityLabel="Invite by link"
									disabled={mutation.isPending}
									onPress={() =>
										void mutation.run(async () => {
											const invite = await sendCreateTopicInvite(topic.id, "share-sheet")
											if (invite === "limited") {
												throw new Error("Daily invite limit reached. It resets tomorrow.")
											}
											await Share.share({
												message: `Carl reads this topic and takes notes. Follow here: ${SITE_URL}${toInvitePath(invite.token)}`,
											})
										})
									}
								>
									<Icon as={Link} className="size-4" />
									<Text>Invite by link</Text>
								</Button>
							)
						}
					/>
				)}
				{!isInspection && (
					<>
						<View className="gap-2">
							<Text className="text-sm font-medium">
								Sources <Text className="text-xs text-link">{`up to ${MAX_TOPIC_SOURCES}`}</Text>
							</Text>
							<TopicSourceEditor fields={fields} />
						</View>
						<View className="gap-2">
							<Text className="text-sm font-medium">Attachments</Text>
							<TopicAttachmentEditor fields={fields} />
						</View>
					</>
				)}
				{/* the image block, for a saved topic. its changes save on their own */}
				{topic && (
					<View className="gap-2">
						<Text className="text-sm font-medium">{TOPIC_IMAGE_LABEL}</Text>
						<TopicImageEditor
							key={toTopicImageEditorKey(topic)}
							editableImage={{ kind: "topic", ...topic }}
							onImageChanged={onTopicImageChanged}
						/>
					</View>
				)}
				{topic?.podcast && !isInspection && (
					<View className="gap-1">
						<PodcastSwitch
							topicPodcast={topic.podcast}
							isPodcastEnabled={fields.isPodcastEnabled}
							isTopicOwner={topic.isTopicOwner}
							canPurchase={canPurchase}
							onPodcastChange={fields.setIsPodcastEnabled}
						/>
						{/* the owner's switch for comments in the topic's podcast episodes */}
						{fields.isPodcastEnabled && (
							<LabeledSwitch
								label={PODCAST_COMMENTS_LABEL}
								isChecked={fields.isPodcastCommentsEnabled}
								isDisabled={!topic.isTopicOwner}
								onChange={fields.setIsPodcastCommentsEnabled}
							/>
						)}
					</View>
				)}
				{/* an inspection Topic's workspaces, saved with the form */}
				<InspectionWorkspacesField
					isInspection={isInspection}
					workspaces={workspaces}
					isDisabled={mutation.isPending}
				/>
				{mutation.error && (
					<Text accessibilityRole="alert" className="text-sm text-destructive">
						{mutation.error}
					</Text>
				)}
				{mutation.error && isDailyTopicLimited && canPurchase && <PlansLink label={PURCHASE_COPY.seePlans} />}
				<View className="flex-row justify-end gap-2">
					<Button variant="outline" accessibilityLabel="Cancel" disabled={mutation.isPending} onPress={onClose}>
						<Text>Cancel</Text>
					</Button>
					<Button
						accessibilityLabel="Save topic"
						disabled={mutation.isPending || workspaces.isPickBlocked}
						onPress={() => void mutation.run(handleSave)}
					>
						<Text>{mutation.isPending ? "Saving…" : "Save"}</Text>
					</Button>
				</View>
			</View>
		</Sheet>
	)
}

// The schedule's fields, an inspection Topic's or a scan Topic's, muted while paused, with an existing Topic's Pause at
// the right end of their row if it fits.
function TopicScheduleFields({
	topic,
	fields,
	isInspection,
	dailyTopicsRemaining,
	dailyTopicLimit,
}: {
	topic: TopicResponse | undefined
	fields: ReturnType<typeof useTopicFields<TopicAttachmentFile>>
	isInspection: boolean
	dailyTopicsRemaining?: number
	dailyTopicLimit?: number
}) {
	// an existing Topic's Pause
	const pauseSwitch = fields.isSchedulePaused !== undefined && (
		<LabeledSwitch
			label={toSchedulePauseLabel(fields.isSchedulePaused)}
			isChecked={fields.isSchedulePaused}
			onChange={fields.setIsSchedulePaused}
		/>
	)

	// an inspection Topic's schedule, or a Topic's scan frequency, its time, and its day (weekly only)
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
				timeZoneLine={{
					scheduledTimeZone: fields.scheduledTimeZone,
					deviceTimeZone: fields.deviceTimeZone,
					onUseDeviceTimeZone: fields.useDeviceTimeZone,
				}}
				isPaused={fields.isSchedulePaused}
				pauseSwitch={pauseSwitch}
			/>
		)
	}
	return (
		<ScheduleFields
			fields={fields}
			dailyTopicsRemaining={dailyTopicsRemaining}
			dailyTopicLimit={dailyTopicLimit}
			topicFrequency={topic?.frequency}
			isPaused={fields.isSchedulePaused}
			pauseSwitch={pauseSwitch}
		/>
	)
}

// A private repository cannot be shared, even when the editor opened from a share action.
function TopicVisibilityFields({
	fields,
	isInspection,
	isPrivateRepository,
	isVisibilityLocked,
}: {
	fields: ReturnType<typeof useTopicFields<TopicAttachmentFile>>
	isInspection: boolean
	isPrivateRepository?: boolean
	isVisibilityLocked?: boolean
}) {
	if (isVisibilityLocked) {
		return null
	}
	return (
		<View className="flex-row flex-wrap gap-3">
			{!isInspection && (
				<View className="min-w-32 flex-1 gap-2">
					<Text className="text-sm font-medium">Max findings</Text>
					<ChoiceSelect
						label="Max findings"
						value={String(fields.maxTopicFindings)}
						options={maxTopicFindingsOptions.map((value) => ({
							value: String(value),
							label: `Carl's top ${value}`,
						}))}
						onChange={(value) => fields.setMaxTopicFindings(Number(value))}
					/>
				</View>
			)}
			{!fields.isSkillPublic && (
				<VisibilitySelect
					isInspection={isInspection}
					isPrivateRepository={isPrivateRepository}
					className="min-w-32 flex-1"
					visibility={fields.visibility}
					onChange={fields.setVisibility}
				/>
			)}
		</View>
	)
}

// an inspection Topic's workspaces at the bottom of its form, and nothing for a Topic that runs Scans
function InspectionWorkspacesField({
	isInspection,
	workspaces,
	isDisabled,
}: {
	isInspection: boolean
	workspaces: InspectionWorkspaces
	isDisabled: boolean
}) {
	if (!isInspection) {
		return null
	}
	return (
		<View className="gap-3">
			<InspectionWorkspacesSection
				workspaces={workspaces}
				isDisabled={isDisabled}
				elements={NEW_INSPECTION_DIALOG_ELEMENTS}
			/>
		</View>
	)
}

/**
 * The podcast switch, with the free plan's short podcast episode and the owner's link to the Plans screen if the
 * topic lacks full podcast episodes and the store sells the user a plan.
 */
function PodcastSwitch({
	topicPodcast,
	isPodcastEnabled,
	isTopicOwner,
	canPurchase,
	onPodcastChange,
}: {
	topicPodcast: NonNullable<TopicResponse["podcast"]>
	isPodcastEnabled: boolean
	isTopicOwner: boolean
	canPurchase: boolean
	onPodcastChange: (isPodcastEnabled: boolean) => void
}) {
	return (
		<>
			<LabeledSwitch
				label="Podcast"
				isChecked={isPodcastEnabled}
				isDisabled={!isTopicOwner}
				onChange={onPodcastChange}
			/>
			{/* the free plan's short podcast episode, and the owner's link to the Plans screen */}
			{!topicPodcast.hasFullPodcastEpisodes && (
				<Text className="text-xs text-muted-foreground">
					{`The free plan keeps each topic's latest ${SHORT_PODCAST_EPISODE_MINUTES}-minute podcast episode`}
				</Text>
			)}
			{!topicPodcast.hasFullPodcastEpisodes && isTopicOwner && canPurchase && (
				<PlansLink
					label={`Upgrade for ${FULL_PODCAST_EPISODE_MINUTES}-minute podcast episodes, every one kept`}
					className="text-xs"
				/>
			)}
		</>
	)
}
