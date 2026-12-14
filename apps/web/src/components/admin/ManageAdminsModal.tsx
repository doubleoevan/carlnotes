import { fetchAdminRolePickerUsers } from "@carlnotes/client/billingClient"
import type { AdminRolePickerPage, AdminRolePickerUser } from "@carlnotes/contracts/admin"
import { type InfiniteData, keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query"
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
	// load the admins a page at a time when the role picker opens
	const client = useQueryClient()
	const rolePickerAdmins = useRolePickerUsers({ signedInUserId, role: "admin" })

	// reload the picker's admins and users, and keep the visible user table in sync after a save
	function updateUserRole(id: string, role: "admin" | "user"): void {
		void client.invalidateQueries({ queryKey: [ROLE_PICKER_QUERY_KEY, signedInUserId] })
		onChanged({ id, role })
	}
	// yourself first, then the rest of the admins in the payload's order, sorted on a copy of the query's list
	const admins = [...(rolePickerAdmins.data ?? [])].sort(
		(firstUser, secondUser) => Number(secondUser.id === signedInUserId) - Number(firstUser.id === signedInUserId),
	)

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
				{rolePickerAdmins.isPending && (
					<div role="status">
						<CoffeeLoading className="min-h-24" />
					</div>
				)}
				{rolePickerAdmins.isError && (
					<p role="alert">
						Couldn’t load users.{" "}
						<Button variant="outline" onClick={() => void rolePickerAdmins.refetch()}>
							Try again
						</Button>
					</p>
				)}
				{rolePickerAdmins.isSuccess && (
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
						<ShowMoreButton rolePickerQuery={rolePickerAdmins}>Show more admins</ShowMoreButton>
						<AddAdminMenu
							signedInUserId={signedInUserId}
							onAddAdmin={(newAdminUser) => void handleAddAdmin(newAdminUser)}
						/>
					</>
				)}
			</DialogContent>
		</Dialog>
	)
}

// the query key every role picker page starts with
const ROLE_PICKER_QUERY_KEY = "admin-role-picker-users"

// the role picker's users of one role whose email or username contains the search, a page at a time, as one list
function useRolePickerUsers({
	signedInUserId,
	role,
	search = "",
	isEnabled = true,
}: {
	signedInUserId: string
	role: "admin" | "user"
	search?: string
	isEnabled?: boolean
}) {
	return useInfiniteQuery({
		queryKey: [ROLE_PICKER_QUERY_KEY, signedInUserId, role, search],
		queryFn: ({ pageParam, signal }) => fetchAdminRolePickerUsers({ role, search, userPageCursor: pageParam, signal }),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (lastPage) => lastPage.userPageCursor ?? undefined,
		select: toRolePickerUsers,
		placeholderData: keepPreviousData,
		enabled: isEnabled,
		gcTime: 0,
		retry: false,
	})
}

// the users of every role picker page loaded, in page order
function toRolePickerUsers(rolePickerData: InfiniteData<AdminRolePickerPage>): AdminRolePickerUser[] {
	return rolePickerData.pages.flatMap((rolePickerPage) => rolePickerPage.users)
}

// the button that loads the role picker's next page, shown while another page follows
function ShowMoreButton({
	rolePickerQuery,
	className,
	children,
}: {
	rolePickerQuery: ReturnType<typeof useRolePickerUsers>
	className?: string
	children: string
}) {
	if (!rolePickerQuery.hasNextPage) {
		return null
	}
	return (
		<Button
			variant="ghost"
			size="sm"
			className={className}
			disabled={rolePickerQuery.isFetchingNextPage}
			onClick={() => void rolePickerQuery.fetchNextPage()}
		>
			{children}
		</Button>
	)
}

// the dropdown menu for adding admins
function AddAdminMenu({
	signedInUserId,
	onAddAdmin,
}: {
	signedInUserId: string
	onAddAdmin: (user: AdminRolePickerUser) => void
}) {
	const [isOpen, setIsOpen] = useState(false)
	const [userFilter, setUserFilter] = useState("")

	// load the users who are not admins, filtered by email or username, once the list opens
	const rolePickerUsers = useRolePickerUsers({
		signedInUserId,
		role: "user",
		search: userFilter.trim(),
		isEnabled: isOpen,
	})
	const filteredUsers = rolePickerUsers.data ?? []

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
					{/* the next page of users, if another follows */}
					<ShowMoreButton rolePickerQuery={rolePickerUsers} className="w-full">
						Show more users
					</ShowMoreButton>
				</div>
				{/* loading, a failed load, or nothing left after filtering */}
				{rolePickerUsers.isPending && <CoffeeLoading className="min-h-16" />}
				{rolePickerUsers.isError && (
					<p role="alert" className="text-muted-foreground px-2 py-2 text-sm">
						Couldn’t load users.
					</p>
				)}
				{rolePickerUsers.isSuccess && filteredUsers.length === 0 && (
					<p className="text-muted-foreground px-2 py-2 text-sm">No matching user.</p>
				)}
			</PopoverContent>
		</Popover>
	)
}
