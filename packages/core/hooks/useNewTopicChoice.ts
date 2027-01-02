import { showClientError } from "@carlnotes/client/apiClient"
import { authClient } from "@carlnotes/client/authClient"
import { toDeviceTimeZone } from "@carlnotes/client/deviceTimeZone"
import { fetchReleasesTopicId, sendCreateReleasesTopic } from "@carlnotes/client/topicClient"
import { isAdminRole } from "@carlnotes/contracts/enums"
import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import type { TopicEditorChoiceHandlers } from "../components/TopicEditorChoice"

type NewTopicChoice = "form" | "inspection" | "skill" | null

// chosenDialog is the open form
type NewTopicChoices = TopicEditorChoiceHandlers & { chosenDialog: NewTopicChoice }

// initialTeam is the Team whose page opened the dialog. onTopicSaved gets the id of the new Topic
type NewTopicChoiceOptions = {
	initialTeam?: TopicDraftTeam
	onTopicSaved: (topicId: string) => void | Promise<void>
	onClose: () => void
}

/** Drop an open Skill form if the user loses their admin role. */
export function newTopicChoices(
	role: string | null | undefined,
	chosenTopicChoice: NewTopicChoice,
	onChoose: (value: NewTopicChoice) => void,
) {
	const isAdmin = isAdminRole(role)
	return {
		chosenDialog: chosenTopicChoice === "skill" && !isAdmin ? null : chosenTopicChoice,
		onChooseTopicForm: () => onChoose("form"),
		onChooseInspection: () => onChoose("inspection"),
		onChooseSkill: isAdmin ? () => onChoose("skill") : undefined,
	}
}

/**
 * Returns the choices of the New Topic dialog and the open form.
 * An admin also gets Skill, and Releases while there is no Releases Topic.
 */
export function useNewTopicChoice(newTopicChoiceOptions: NewTopicChoiceOptions): NewTopicChoices {
	const { data } = authClient().useSession()
	const userRole = data?.user.role
	const [newTopicChoice, setNewTopicChoice] = useState<NewTopicChoice>(null)
	const { stopWaitingForReleasesTopic, ...releasesTopicChoice } = useReleasesTopicChoice({
		isAdmin: isAdminRole(userRole),
		...newTopicChoiceOptions,
	})

	// stop waiting for a Releases Topic that is still being created, because the user made another choice
	const changeChoice = (nextChoice: NewTopicChoice): void => {
		stopWaitingForReleasesTopic()
		setNewTopicChoice(nextChoice)
	}
	return { ...newTopicChoices(userRole, newTopicChoice, changeChoice), ...releasesTopicChoice }
}

// returns the Releases choice, which creates the Releases Topic and opens it without a form
function useReleasesTopicChoice({
	isAdmin,
	initialTeam,
	onTopicSaved,
	onClose,
}: NewTopicChoiceOptions & { isAdmin: boolean }): Pick<
	TopicEditorChoiceHandlers,
	"onChooseReleasesTopic" | "isCreatingReleasesTopic"
> & { stopWaitingForReleasesTopic: () => void } {
	// read again each time the dialog opens, because another admin may have made the Topic or deleted it
	const { data: releasesTopicId } = useQuery({
		queryKey: ["releases-topic-id"],
		queryFn: fetchReleasesTopicId,
		enabled: isAdmin,
		gcTime: 0,
	})
	const createReleasesTopicMutation = useMutation({
		mutationFn: () => sendCreateReleasesTopic({ scheduledTimeZone: toDeviceTimeZone(), teamId: initialTeam?.teamId }),
		retry: false,
		networkMode: "always",
		// keep the dialog open, so that the user can choose again
		onError: (error) => {
			console.error("releases topic create failed", error)
			showClientError(error.message)
		},
	})

	// open the new Releases Topic, unless the user has closed the dialog or made another choice
	const handleChooseReleasesTopic = (): void =>
		createReleasesTopicMutation.mutate(undefined, {
			onSuccess: async (topicId) => {
				await onTopicSaved(topicId)
				onClose()
			},
		})
	return {
		onChooseReleasesTopic: isAdmin && releasesTopicId === null ? handleChooseReleasesTopic : undefined,
		isCreatingReleasesTopic: createReleasesTopicMutation.isPending || createReleasesTopicMutation.isSuccess,
		stopWaitingForReleasesTopic: createReleasesTopicMutation.reset,
	}
}
