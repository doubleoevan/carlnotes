import {
	type RepositoryPriorityElements,
	RepositoryPriorities as SharedRepositoryPriorities,
} from "@carlnotes/core/components/RepositoryPriorities"
import { Button } from "@/components/primitives/button"
import { ACCOUNT_FIELD_ELEMENTS } from "./AccountFields"

export function RepositoryPriorities({ ownerId }: { ownerId: string }) {
	return <SharedRepositoryPriorities ownerId={ownerId} elements={repositoryPriorityElements} />
}
export const repositoryPriorityElements: RepositoryPriorityElements = {
	Panel: ({ children }) => (
		<ACCOUNT_FIELD_ELEMENTS.Card>
			<div className="grid min-w-0 gap-3">{children}</div>
		</ACCOUNT_FIELD_ELEMENTS.Card>
	),
	Row: ({ children }) => <div className="flex flex-wrap items-center gap-2">{children}</div>,
	Heading: ACCOUNT_FIELD_ELEMENTS.Heading,
	Name: ({ children }) => <span className="min-w-0 flex-1 break-all">{children}</span>,
	Note: ({ children }) => <span className="text-sm text-muted-foreground">{children}</span>,
	Action: ({ label, accessibleName, isHighlighted, disabled, onPress }) => (
		<Button
			variant={isHighlighted ? "default" : "outline"}
			size={isHighlighted ? "default" : "sm"}
			aria-label={accessibleName ?? label}
			disabled={disabled}
			onClick={onPress}
		>
			{label}
		</Button>
	),
}
