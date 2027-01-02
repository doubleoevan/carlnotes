import type { SearchedUser } from "@carlnotes/contracts/admin"
import { USER_SEARCH_QUERY_KEY, useUserSearch } from "@carlnotes/core/hooks/useUserSearch"
import { useQueryClient } from "@tanstack/react-query"
import { ShieldUser, X } from "lucide-react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { UserAvatar } from "@/components/branding/UserAvatar"
import { IconButton } from "@/components/common/IconButton"
import { UserSearchMenu } from "@/components/common/UserSearchMenu"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/primitives/dialog"
import { type AdminUserChange, changeUserRole } from "@/lib/userRoleChange"

/**
 * The modal for an admin to add and remove other admins.
 */
export function ManageAdminsModal({
	signedInUserId,
	onClose,
	onChanged,
}: {
	signedInUserId: string
	onClose: () => void
	onChanged: (change: AdminUserChange) => void
}) {
	// load the admins a page at a time when the modal opens
	const client = useQueryClient()
	const adminSearch = useUserSearch({ signedInUserId, searchedRole: "admin" })

	// reload the admins and the users to add, and keep the visible user table in sync after a save
	function updateUserRole(id: string, role: "admin" | "user"): void {
		void client.invalidateQueries({ queryKey: [USER_SEARCH_QUERY_KEY, signedInUserId] })
		onChanged({ id, role })
	}
	// yourself first, then the rest of the admins in the payload's order, sorted on a copy of the query's list
	const admins = [...(adminSearch.data ?? [])].sort(
		(firstUser, secondUser) => Number(secondUser.id === signedInUserId) - Number(firstUser.id === signedInUserId),
	)

	// promote a user to an admin and show a toast
	const handleAddAdmin = async (user: SearchedUser): Promise<void> => {
		if (await changeUserRole({ userId: user.id, username: user.username, role: "admin" })) {
			updateUserRole(user.id, "admin")
		}
	}

	// demote an admin to a user and show a toast
	const handleRemoveAdmin = async (admin: SearchedUser): Promise<void> => {
		if (await changeUserRole({ userId: admin.id, username: admin.username, role: "user" })) {
			updateUserRole(admin.id, "user")
		}
	}

	return (
		<Dialog open onOpenChange={onClose}>
			<DialogContent className="sm:max-w-md">
				<DialogTitle className="flex items-center gap-2">
					<ShieldUser className="size-5" />
					Manage admins
				</DialogTitle>
				<DialogDescription>An admin sees every user, team, and topic, and this console.</DialogDescription>
				{adminSearch.isPending && (
					<div role="status">
						<CoffeeLoading className="min-h-24" />
					</div>
				)}
				{adminSearch.isError && (
					<p role="alert">
						Couldn’t load users.{" "}
						<Button variant="outline" onClick={() => void adminSearch.refetch()}>
							Try again
						</Button>
					</p>
				)}
				{adminSearch.isSuccess && (
					<>
						{/* the current admins, each removable but yourself */}
						<ul className="space-y-2">
							{admins.map((admin) => (
								<li key={admin.id} className="flex items-center gap-2 text-sm">
									<UserAvatar
										userId={admin.id}
										username={admin.username}
										avatarVersion={admin.avatarVersion}
										className="size-6"
									/>
									<span className="min-w-0 flex-1 truncate">
										{admin.username}
										<span className="text-muted-foreground">{` · ${admin.email}`}</span>
									</span>
									{admin.id !== signedInUserId && (
										<IconButton
											tooltip={
												<>
													Remove <span className="font-semibold">{admin.username}</span> as admin
												</>
											}
											ariaLabel={`Remove ${admin.username} as admin`}
											onClick={() => void handleRemoveAdmin(admin)}
										>
											<X className="size-4" />
										</IconButton>
									)}
								</li>
							))}
						</ul>
						{adminSearch.hasNextPage && (
							<Button
								variant="ghost"
								size="sm"
								disabled={adminSearch.isFetchingNextPage}
								onClick={() => void adminSearch.fetchNextPage()}
							>
								Show more admins
							</Button>
						)}
						{/* the users who are not admins, each promoted by a press */}
						<UserSearchMenu
							signedInUserId={signedInUserId}
							searchedRole="user"
							label="Add an admin"
							placeholder="add by email…"
							onPickUser={(pickedUser) => void handleAddAdmin(pickedUser)}
						/>
					</>
				)}
			</DialogContent>
		</Dialog>
	)
}
