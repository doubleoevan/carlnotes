import { showClientError } from "@carlnotes/client/apiClient"
import { authClient } from "@carlnotes/client/authClient"
import { DailyTopicLimitError, sendCreateTopicInvite, sendUserInvite } from "@carlnotes/client/topicClient"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { PURCHASE_COPY } from "@carlnotes/contracts/plans"
import { toInvitePath } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import { isFixedTopicSetting, isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { type IncompleteSkill, updateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { MAX_TOPIC_SOURCES, TOPIC_NAME_CHARS, type TopicResponse } from "@carlnotes/contracts/topics"
import { InspectionWorkspacesSection } from "@carlnotes/core/components/InspectionWorkspacesSection"
import {
	type InspectionWorkspaceRequests,
	type InspectionWorkspaces,
	useInspectionWorkspaces,
} from "@carlnotes/core/hooks/useInspectionWorkspaces"
import { toUpdateTopicPayload, useTopicFields } from "@carlnotes/core/hooks/useTopicFields"
import { useTopicTeamChoice } from "@carlnotes/core/hooks/useTopicTeamChoice"
import { toEditTopicTitle } from "@carlnotes/core/lib/inspectionTopicPage"
import { DAILY_TOPIC_LIMIT_HINTS, MISSING_FIELD_NOTES, saveTopic } from "@carlnotes/core/lib/saveTopic"
import { PODCAST_COMMENTS_LABEL } from "@carlnotes/core/lib/socialLabels"
import { TOPIC_IMAGE_LABEL, toTopicImageEditorKey } from "@carlnotes/core/lib/topicImageEditor"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { Link, X } from "lucide-react-native"
import { useRef, useState } from "react"
import { Share, View } from "react-native"
import { PlansLink } from "@/components/account/PlansLink"
import { LabeledSwitch } from "@/components/common/LabeledSwitch"
import { deletePickedFile } from "@/components/common/pickedFileCache"
import { Sheet } from "@/components/common/Sheet"
import { NEW_INSPECTION_DIALOG_ELEMENTS } from "@/components/inspection/NewInspectionDialog"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { usePageMutation } from "@/hooks/usePageMutation"
import { useTopicFeed } from "@/providers/TopicFeedProvider"
import { PromptSourceUrls, SkillPackageFields, TopicSharingFields } from "./EditTopicFields"
import { PodcastSwitch } from "./PodcastSwitch"
import { TagPicker } from "./TagPicker"
import {
	TopicAttachButton,
	TopicAttachmentEditor,
	type TopicAttachmentFile,
	uploadTopicAttachment,
	useTopicAttachmentCleanup,
} from "./TopicAttachmentEditor"
import { TopicImageEditor } from "./TopicImageEditor"
import { TopicScheduleFields } from "./TopicScheduleFields"
import { TopicSourceEditor } from "./TopicSourceEditor"
import { TopicVisibilityFields } from "./TopicVisibilityFields"

/**
 * Shows the web's Topic form in a native sheet, without the settings that code sets for the Topic's kind.
 * An inspection Topic's form also has no attachments, and it has the workspaces.
 */
export function EditTopicModal({
	topic,
	workspaceRequests,
	initialTeam,
	isNewSkill = false,
	incompleteSkill,
	isMakingTopicPublic,
	onClose,
	onTopicSaved,
	onTopicImageChanged,
}: {
	workspaceRequests?: InspectionWorkspaceRequests
	topic?: TopicResponse
	isNewSkill?: boolean
	// the Skill that Make a Skill could not finish, which fills in the form of a new Skill
	incompleteSkill?: IncompleteSkill
	// the team a new topic starts with, or null for a Skill that still needs a team
	initialTeam?: { teamId: string; name: string } | null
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
		incompleteSkill,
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
		if (!(isFixedTopicSetting(topic, "prompt") || fields.prompt.trim())) {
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
				{/* the same field order as the browser editor, without the settings that code sets */}
				<SessionTextInput
					label="Title"
					value={fields.name}
					onChangeText={fields.setName}
					maxLength={TOPIC_NAME_CHARS}
				/>
				{fields.packageField && <SkillPackageFields packageField={fields.packageField} />}
				{!isFixedTopicSetting(topic, "prompt") && (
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
					topicFields={fields}
					dailyTopicsRemaining={topicFeed?.dailyTopicsRemaining}
					dailyTopicLimit={topicFeed?.dailyTopicLimit}
				/>
				<TopicVisibilityFields topic={topic} topicFields={fields} />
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
				<TopicSourceAndAttachmentFields topic={topic} fields={fields} />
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
				{topic?.podcast && !isFixedTopicSetting(topic, "isPodcastEnabled") && (
					<View className="gap-1">
						<PodcastSwitch
							topicPodcast={topic.podcast}
							isPodcastEnabled={fields.isPodcastEnabled}
							isTopicOwner={topic.isTopicOwner}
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

// The Sources unless code sets them, and the attachments of a Topic that runs Scans.
function TopicSourceAndAttachmentFields({
	topic,
	fields,
}: {
	topic: TopicResponse | undefined
	fields: ReturnType<typeof useTopicFields<TopicAttachmentFile>>
}) {
	return (
		<>
			{!isFixedTopicSetting(topic, "sources") && (
				<View className="gap-2">
					<Text className="text-sm font-medium">
						Sources <Text className="text-xs text-link">{`up to ${MAX_TOPIC_SOURCES}`}</Text>
					</Text>
					<TopicSourceEditor fields={fields} />
				</View>
			)}
			{!isInspectionTopic(topic) && (
				<View className="gap-2">
					<Text className="text-sm font-medium">Attachments</Text>
					<TopicAttachmentEditor fields={fields} />
				</View>
			)}
		</>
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
