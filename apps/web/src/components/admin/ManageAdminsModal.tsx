import { fetchAdminRolePickerUsers } from "@carlnotes/client/billingClient"
import type { AdminRolePickerUser } from "@carlnotes/contracts/admin"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronsUpDown, ShieldUser, X } from "lucide-react"
import { useState } from "react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { UserAvatar } from "@/components/branding/UserAvatar"
import { IconButton } from "@/components/common/IconButton"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/primitives/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { FIELD_TRIGGER_CLASS, MENU_OPTION_CLASS } from "@/lib/styleClasses"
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
	// load users when the role picker opens
	const client = useQueryClient()
	const queryKey = ["admin-role-picker-users", signedInUserId]
	const rolePickerUsers = useQuery({
		queryKey,
		queryFn: ({ signal }) => fetchAdminRolePickerUsers(signal),
		gcTime: 0,
		retry: false,
	})
	const users = rolePickerUsers.data ?? []

	// keep the picker and the visible user table in sync after a save
	function updateUserRole(id: string, role: "admin" | "user"): void {
		client.setQueryData<AdminRolePickerUser[]>(queryKey, (rows) =>
			rows?.map((row) => (row.id === id ? { ...row, role } : row)),
		)
		onChanged({ id, role })
	}
	// yourself first, then the rest of the users in the payload's order
	const admins = users
		.filter((user) => isAdminRole(user.role))
		.sort((firstUser, secondUser) => Number(secondUser.id === signedInUserId) - Number(firstUser.id === signedInUserId))

	// promote a user to an admin and show a toast
	const handleAddAdmin = async (user: AdminRolePickerUser): Promise<void> => {
		if (await changeUserRole({ userId: user.id, username: user.username, role: "admin" })) {
			updateUserRole(user.id, "admin")
		}
	}

	// demote an admin to a user and show a toast
	const handleRemoveAdmin = async (admin: AdminRolePickerUser): Promise<void> => {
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
				{rolePickerUsers.isPending && (
					<div role="status">
						<CoffeeLoading className="min-h-24" />
					</div>
				)}
				{rolePickerUsers.isError && (
					<p role="alert">
						Couldn’t load users.{" "}
						<Button variant="outline" onClick={() => void rolePickerUsers.refetch()}>
							Try again
						</Button>
					</p>
				)}
				{rolePickerUsers.isSuccess && (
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
						<AddAdminMenu
							users={users.filter((user) => !isAdminRole(user.role))}
							onAddAdmin={(user) => void handleAddAdmin(user)}
						/>
					</>
				)}
			</DialogContent>
		</Dialog>
	)
}

// the dropdown menu for adding admins
function AddAdminMenu({
	users,
	onAddAdmin,
}: {
	users: AdminRolePickerUser[]
	onAddAdmin: (user: AdminRolePickerUser) => void
}) {
	const [isOpen, setIsOpen] = useState(false)
	const [userFilter, setUserFilter] = useState("")

	// filter the list by email or username
	const query = userFilter.trim().toLowerCase()
	const filteredUsers = users.filter((user) => `${user.email} ${user.username}`.toLowerCase().includes(query))

	// selecting promotes, closes the list, and clears the filter for the next open
	const handleSelectAdmin = (user: AdminRolePickerUser): void => {
		onAddAdmin(user)
		setIsOpen(false)
		setUserFilter("")
	}

	return (
		<Popover open={isOpen} onOpenChange={setIsOpen}>
			<PopoverTrigger asChild>
				<button type="button" className={FIELD_TRIGGER_CLASS}>
					<span className="text-muted-foreground">add by email…</span>
					<ChevronsUpDown className="size-4 shrink-0 opacity-50" />
				</button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-(--radix-popover-trigger-width)" bodyClassName="p-1">
				{/* the search filter, then the filtered users. the popover does not move focus when it opens */}
				<input
					// biome-ignore lint/a11y/noAutofocus: this field is why the panel opens
					autoFocus
					value={userFilter}
					onChange={(event) => setUserFilter(event.target.value)}
					placeholder="Search…"
					aria-label="Filter the users"
					className="placeholder:text-muted-foreground mb-1 w-full bg-transparent px-2 py-1.5 text-sm outline-none"
				/>
				<div className="max-h-56 overflow-y-auto">
					{filteredUsers.map((user) => (
						<button key={user.id} type="button" onClick={() => handleSelectAdmin(user)} className={MENU_OPTION_CLASS}>
							<UserAvatar
								userId={user.id}
								username={user.username}
								avatarVersion={user.avatarVersion}
								className="size-5 shrink-0"
							/>
							<span className="min-w-0 flex-1 truncate">
								{user.username}
								<span className="text-muted-foreground">{` · ${user.email}`}</span>
							</span>
						</button>
					))}
				</div>
				{/* nothing left after filtering */}
				{filteredUsers.length === 0 && <p className="text-muted-foreground px-2 py-2 text-sm">No matching user.</p>}
			</PopoverContent>
		</Popover>
	)
}
