import {
	type FixPromptExportScope,
	FixPromptButton as SharedFixPromptButton,
	FixPromptExportButton as SharedFixPromptExportButton,
} from "@carlnotes/core/components/FixPromptButton"
import type { FixPromptExportRequests, FixPromptRequests } from "@carlnotes/core/hooks/useFixPrompt"
import { type ComponentRef, type ComponentType, type RefObject, useMemo, useRef } from "react"
import type { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { FixPromptDialog, FixPromptExportDialog } from "./FixPromptDialog"

// the button a sheet returns focus to
type TriggerRef = RefObject<ComponentRef<typeof View> | null>

/**
 * The "Fix prompt" button of one Inspection Finding, an outline button that opens its Fix Prompt sheet and gets focus
 * back once the sheet closes. The caller shows it only to whoever passes `fixPrompt:read`.
 */
export function FixPromptButton({
	topicId,
	inspectionFindingId,
	requests,
}: {
	topicId: string
	inspectionFindingId: string
	requests?: FixPromptRequests
}) {
	const elements = useTriggerButtonElements(FixPromptDialog)
	return (
		<SharedFixPromptButton
			topicId={topicId}
			inspectionFindingId={inspectionFindingId}
			requests={requests}
			elements={elements}
		/>
	)
}

/**
 * The "Export prompt" button of an inspection Topic's issues list, an outline button that opens the export sheet of
 * every open issue the list holds and gets focus back once the sheet closes. The caller shows it only to whoever
 * passes `fixPrompt:read`.
 */
export function FixPromptExportButton({
	topicId,
	topicName,
	label,
	requests,
	...exportScope
}: FixPromptExportScope & {
	topicId: string
	topicName: string
	label?: string
	requests?: FixPromptExportRequests
}) {
	const elements = useTriggerButtonElements(FixPromptExportDialog)
	return (
		<SharedFixPromptExportButton
			topicId={topicId}
			topicName={topicName}
			label={label}
			requests={requests}
			{...exportScope}
			elements={elements}
		/>
	)
}

// the small outline button the sheet returns focus to, and the sheet that returns it, memoized so both stay mounted
function useTriggerButtonElements<DialogProps extends object>(
	Dialog: ComponentType<DialogProps & { triggerRef?: TriggerRef; onClose: () => void }>,
) {
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return useMemo(
		() => ({
			// biome-ignore lint/correctness/noComponentHookFactories: memoized on the trigger, so the button stays mounted
			Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
				<Button
					ref={triggerRef}
					variant="outline"
					size="sm"
					accessibilityLabel={label}
					onPress={onPress}
					className="self-start"
				>
					<Text>{label}</Text>
				</Button>
			),
			// biome-ignore lint/correctness/noComponentHookFactories: memoized on the trigger, so the sheet stays mounted
			Dialog: (dialogProps: DialogProps & { onClose: () => void }) => (
				<Dialog {...dialogProps} triggerRef={triggerRef} />
			),
		}),
		[Dialog],
	)
}
