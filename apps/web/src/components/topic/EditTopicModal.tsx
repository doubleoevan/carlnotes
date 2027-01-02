import { authClient } from "@carlnotes/client/authClient"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { isFixedTopicSetting, isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { IncompleteSkill } from "@carlnotes/contracts/topicPayloads"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { InspectionWorkspacesSection } from "@carlnotes/core/components/InspectionWorkspacesSection"
import {
	type InspectionWorkspaceRequests,
	useInspectionWorkspaces,
} from "@carlnotes/core/hooks/useInspectionWorkspaces"
import { toEditTopicTitle } from "@carlnotes/core/lib/inspectionTopicPage"
import { PODCAST_COMMENTS_LABEL } from "@carlnotes/core/lib/socialLabels"
import { TOPIC_IMAGE_LABEL, toTopicImageEditorKey } from "@carlnotes/core/lib/topicImageEditor"
import { cn } from "@carlnotes/nightshift/classNames"
import { useNavigate } from "@tanstack/react-router"
import { useId, useRef, useState } from "react"
import { toast } from "sonner"
import { FieldLabel } from "@/components/common/FieldLabel"
import { NEW_INSPECTION_DIALOG_ELEMENTS } from "@/components/inspection/NewInspectionDialog"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/components/primitives/dialog"
import { Input } from "@/components/primitives/input"
import { Switch } from "@/components/primitives/switch"
import { useTopicFeedReader } from "@/providers/TopicFeedProvider"
import { PromptSourceUrls, SkillPackageFields, SourceLimitNote, TopicSharingFields } from "./EditTopicFields"
import { PodcastSwitch } from "./PodcastSwitch"
import { MISSING_FIELD_NOTES, saveTopic, showSaveError } from "./saveTopic"
import { TagPicker } from "./TagPicker"
import { stageFiles, TopicAttachmentEditor } from "./TopicAttachmentEditor"
import { TopicImageEditor } from "./TopicImageEditor"
import { TopicPromptComposer } from "./TopicPromptComposer"
import { TopicScheduleFields } from "./TopicScheduleFields"
import { TopicSourceEditor } from "./TopicSourceEditor"
import { useTopicTeamChoice } from "./TopicTeamSelect"
import { TopicVisibilityFields } from "./TopicVisibilityFields"
import { useTopicFields } from "./useTopicFields"

/**
 * The edit topic modal for editing or creating a new topic. The form leaves out the settings that the Topic's kind
 * fixes. An inspection Topic's form also leaves out the attachments and adds the workspaces.
 */
export function EditTopicModal({
	topic,
	workspaceRequests,
	isMakingTopicPublic,
	initialTeam,
	isNewSkill = false,
	incompleteSkill,
	onClose,
	onTopicSaved,
	onTopicImageChanged,
}: {
	workspaceRequests?: InspectionWorkspaceRequests
	topic?: TopicResponse
	// opens with public already selected, staged like any other edit. nothing changes until the owner saves
	isMakingTopicPublic?: boolean
	isNewSkill?: boolean
	// the Skill that Make a Skill could not finish, which fills in the form of a new Skill
	incompleteSkill?: IncompleteSkill
	// the team a new topic starts with, when opened from the team page, or null for a Skill that still needs a team
	initialTeam?: { teamId: string; name: string } | null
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
		incompleteSkill,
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
		if (!(isFixedTopicSetting(topic, "prompt") || fields.prompt.trim())) {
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

				{fields.packageField && <SkillPackageFields packageField={fields.packageField} />}
				{/* the topic prompt: pasting, dropping, or selecting a file here stages it as an attachment.
				    a url written here becomes a Source that the PromptSourceUrls component can be used to remove.
				    an inspection Topic's prompt is its inspection's */}
				<div
					hidden={isFixedTopicSetting(topic, "prompt")}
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
					topicFields={fields}
					dailyTopicsRemaining={topicFeed?.dailyTopicsRemaining}
					dailyTopicLimit={topicFeed?.dailyTopicLimit}
				/>

				<TopicVisibilityFields topic={topic} topicFields={fields} />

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
				<div hidden={isFixedTopicSetting(topic, "sources")}>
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
				{topic?.podcast && !isFixedTopicSetting(topic, "isPodcastEnabled") && (
					<div>
						<FieldLabel htmlFor={podcastSwitchId}>Podcast</FieldLabel>
						<PodcastSwitch
							podcastSwitchId={podcastSwitchId}
							topic={topic}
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
