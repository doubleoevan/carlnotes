// the admin's button that makes the Skill of a Finding's package
import { showClientError } from "@carlnotes/client/apiClient"
import { toDeviceTimeZone } from "@carlnotes/client/deviceTimeZone"
import { sendMakeSkill } from "@carlnotes/client/topicClient"
import { TOPIC_KIND_DEFINITIONS, type TopicKindIcon } from "@carlnotes/contracts/topicKinds"
import type { IncompleteSkill } from "@carlnotes/contracts/topicPayloads"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type ComponentType, useState } from "react"
import { reloadFindings } from "../hooks/useTopicFindingActions"
import { MAKE_SKILL_LABEL, toMakeSkillConfirmation } from "../lib/confirmationCopy"
import type { ConfirmElementProps } from "../lib/confirmElement"
import { visitAction } from "../lib/visitActions"

const MAKING_SKILL_LABEL = "Making a Skill…"

export type MakeSkillButtonProps = {
	findingId: string
	// what the confirmation names, as "eslint 10.0.0"
	findingTitle: string
	// opens the page of the Skill that the press made or found
	onOpenSkill: (topicId: string) => void
}

// each app's action button, confirmation and Skill form
export type MakeSkillButtonElements = {
	ActionButton: ComponentType<{ label: string; icon: TopicKindIcon; isDisabled: boolean; onPress: () => void }>
	Confirm: ComponentType<ConfirmElementProps>
	SkillForm: ComponentType<{
		incompleteSkill: IncompleteSkill
		onClose: () => void
		onSkillSaved: (topicId: string) => Promise<void>
	}>
}

/**
 * Makes the Skill of a Finding's package once the admin confirms, and opens it. If a value is missing, the Skill form
 * opens with every other value filled in, and nothing is made before the admin saves.
 */
export function MakeSkillButton({
	findingId,
	findingTitle,
	onOpenSkill,
	elements: { ActionButton, Confirm, SkillForm },
}: MakeSkillButtonProps & { elements: MakeSkillButtonElements }) {
	const queryClient = useQueryClient()
	const [isConfirmationOpen, setIsConfirmationOpen] = useState(false)
	const [incompleteSkill, setIncompleteSkill] = useState<IncompleteSkill | null>(null)
	const makeSkillMutation = useMutation({
		mutationFn: () => sendMakeSkill(findingId, { scheduledTimeZone: toDeviceTimeZone() }),
		retry: false,
		networkMode: "always",
		// reload the findings so that the Finding links to its Skill, even if the user has closed the popup
		onSuccess: (makeSkillResponse) => {
			if ("id" in makeSkillResponse) {
				reloadFindings(queryClient)
			}
		},
		onError: (error) => {
			console.error("skill create failed", error)
			showClientError(error.message)
		},
	})

	// open the Skill or the Skill form, unless the user has closed the popup
	const handleConfirm = async (): Promise<void> => {
		setIsConfirmationOpen(false)
		visitAction("visit_skill_action", { action: "make" })
		makeSkillMutation.mutate(undefined, {
			onSuccess: (makeSkillResponse) => {
				if ("id" in makeSkillResponse) {
					onOpenSkill(makeSkillResponse.id)
				} else {
					setIncompleteSkill(makeSkillResponse)
				}
			},
		})
	}

	// open the Skill that the saved form made
	const handleSkillSaved = async (topicId: string): Promise<void> => {
		reloadFindings(queryClient)
		onOpenSkill(topicId)
	}
	return (
		<>
			<ActionButton
				label={makeSkillMutation.isPending ? MAKING_SKILL_LABEL : MAKE_SKILL_LABEL}
				icon={TOPIC_KIND_DEFINITIONS.skill.topicKindIcon}
				isDisabled={makeSkillMutation.isPending}
				onPress={() => setIsConfirmationOpen(true)}
			/>
			{isConfirmationOpen && (
				<Confirm
					{...toMakeSkillConfirmation(findingTitle)}
					confirmVariant="default"
					onConfirm={handleConfirm}
					onClose={() => setIsConfirmationOpen(false)}
				/>
			)}
			{incompleteSkill && (
				<SkillForm
					incompleteSkill={incompleteSkill}
					onClose={() => setIncompleteSkill(null)}
					onSkillSaved={handleSkillSaved}
				/>
			)}
		</>
	)
}
