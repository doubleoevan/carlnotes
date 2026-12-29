import { authClient } from "@carlnotes/client/authClient"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { useState } from "react"

type Choice = "form" | "inspection" | "skill" | null

/** Drop an open Skill form if the user loses their admin role. */
export function newTopicChoices(role: string | null | undefined, chosen: Choice, choose: (value: Choice) => void) {
	const admin = isAdminRole(role)
	return {
		chosenDialog: chosen === "skill" && !admin ? null : chosen,
		onChooseTopicForm: () => choose("form"),
		onChooseInspection: () => choose("inspection"),
		onChooseSkill: admin ? () => choose("skill") : undefined,
	}
}

export function useNewTopicChoice() {
	const { data } = authClient().useSession()
	const [choice, choose] = useState<Choice>(null)
	return newTopicChoices(data?.user.role, choice, choose)
}
