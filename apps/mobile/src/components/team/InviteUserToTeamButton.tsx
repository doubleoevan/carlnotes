import { authClient } from "@carlnotes/client/authClient"
import { sendDeleteTeamInvite, sendRemoveTeamMember } from "@carlnotes/client/teamClient"
import { sendUserInvite } from "@carlnotes/client/topicClient"
import { isLeaderRole } from "@carlnotes/contracts/enums"
import type { ProfileTeamStatus } from "@carlnotes/contracts/profiles"
import { toProfilePath } from "@carlnotes/contracts/seo"
import { useProfileTeamStatuses } from "@carlnotes/core/hooks/useProfileTeamStatuses"
import { toDeleteSentInviteConfirmation, toRemoveMemberConfirmation } from "@carlnotes/core/lib/confirmationCopy"
import { Plus, Users, X } from "lucide-react-native"
import { useState } from "react"
import { View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { showConfirmAlert } from "@/components/common/ConfirmDialog"
import { Sheet } from "@/components/common/Sheet"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { usePageMutation } from "@/hooks/usePageMutation"
import {
	PLAIN_PAGE_BUTTON_CLASS,
	PLAIN_PAGE_BUTTON_ICON_CLASS,
	PLAIN_PAGE_BUTTON_TEXT_CLASS,
} from "@/pageButtonClasses"
import { openSessionScreen } from "@/sessionReturnPath"
import { EditTeamModal } from "./EditTeamModal"

/**
 * Matches the profile Team Up menu's invitation, removal, and leader permissions.
 */
export function InviteUserToTeamButton({
	profileUserId,
	profileUsername,
}: {
	profileUserId: string
	profileUsername: string
}) {
	const { data: session } = authClient().useSession()
	const [isOpen, setIsOpen] = useState(false)
	const [isCreating, setIsCreating] = useState(false)
	const { profileTeamStatuses, handleLoadProfileTeamStatuses, error } = useProfileTeamStatuses(
		session?.user.id,
		profileUserId,
	)
	const mutation = usePageMutation(() => {
		handleLoadProfileTeamStatuses()
	})
	const isInviteUserToTeamIconFilled = profileTeamStatuses?.some((team) => team.status !== "none")
	return (
		<>
			<Button
				variant="outline"
				className={PLAIN_PAGE_BUTTON_CLASS}
				accessibilityLabel="Team Up"
				onPress={() => {
					if (!session) {
						openSessionScreen({
							screen: "/sign-up",
							returnPath: toProfilePath(profileUserId),
							cta: "profile-team-up",
						})
						return
					}
					// load team choices for the signed-in account
					setIsOpen(true)
					handleLoadProfileTeamStatuses()
				}}
			>
				<Icon
					as={Users}
					className={PLAIN_PAGE_BUTTON_ICON_CLASS}
					fill={isInviteUserToTeamIconFilled ? "currentColor" : "none"}
				/>
				<Text className={PLAIN_PAGE_BUTTON_TEXT_CLASS}>Team Up</Text>
			</Button>
			{isOpen && (
				<Sheet title="Team Up" onClose={() => setIsOpen(false)}>
					{profileTeamStatuses === null && <CoffeeLoading />}
					{error && <Text className="text-destructive">{error.message}</Text>}
					{profileTeamStatuses?.map((team) => (
						<View key={team.teamId} className="flex-row items-center gap-2">
							{team.status === "none" ? (
								<Button
									variant="ghost"
									className="flex-1 justify-start"
									accessibilityLabel={`Invite ${profileUsername} to ${team.name}`}
									disabled={mutation.isPending}
									onPress={() =>
										void mutation.run(async () => {
											const rejection = await sendUserInvite({ teamId: team.teamId }, { username: profileUsername })
											if (rejection) {
												throw new Error(`The invite to @${profileUsername} didn't go through.`)
											}
										})
									}
								>
									<Text>{team.name}</Text>
								</Button>
							) : (
								<>
									<Text className="flex-1 py-3 text-sm">{team.name}</Text>
									<Button
										variant="ghost"
										size="icon"
										accessibilityLabel={
											team.status === "member"
												? `Remove ${profileUsername} from ${team.name}`
												: `Delete invite to ${team.name}`
										}
										disabled={
											mutation.isPending ||
											(team.status === "member" ? !isLeaderRole(team.role) : !team.canDeleteInvite)
										}
										onPress={() =>
											showConfirmAlert({
												...(team.status === "member"
													? toRemoveMemberConfirmation({ username: profileUsername, teamName: team.name })
													: toDeleteSentInviteConfirmation(team.name)),
												onConfirm: () =>
													void mutation.run(async () => {
														await removeProfileTeam({ team, profileUserId })
													}),
											})
										}
									>
										<Icon as={X} className="size-4" />
									</Button>
								</>
							)}
						</View>
					))}
					{mutation.error && <Text className="text-destructive">{mutation.error}</Text>}
					<Button
						variant="ghost"
						className="justify-start"
						accessibilityLabel="New team"
						onPress={() => {
							setIsOpen(false)
							setIsCreating(true)
						}}
					>
						<Icon as={Plus} className="size-4" />
						<Text>New team</Text>
					</Button>
				</Sheet>
			)}
			{isCreating && (
				<EditTeamModal initialInvites={[{ username: profileUsername }]} onClose={() => setIsCreating(false)} />
			)}
		</>
	)
}

// keep member removal and invitation cancellation behind their existing permissions
async function removeProfileTeam({
	team,
	profileUserId,
}: {
	team: ProfileTeamStatus
	profileUserId: string
}): Promise<void> {
	if (team.status === "member") {
		await sendRemoveTeamMember(team.teamId, profileUserId)
	} else if (team.inviteId) {
		await sendDeleteTeamInvite(team.teamId, team.inviteId)
	}
}
