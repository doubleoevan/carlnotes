// a role change from the admin console, with a toast for its result

import { sendUserRole } from "@carlnotes/client/billingClient"
import type { AdminUserRow } from "@carlnotes/contracts/admin"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { userBudgetCents } from "@carlnotes/contracts/plans"
import { toast } from "sonner"

export type AdminUserChange = Pick<AdminUserRow, "id"> &
	Partial<Pick<AdminUserRow, "role" | "plan" | "budgetOverrideCents" | "isAdminBlocked">>

/** Applies a saved edit without replacing concurrent edits or refreshing other accounts. */
export function applyAdminUserChange(users: AdminUserRow[], change: AdminUserChange): AdminUserRow[] {
	return users.map((user) => {
		if (user.id !== change.id) {
			return user
		}

		// resolve the budget from the new role, plan and override
		const updatedUser = { ...user, ...change }
		return { ...updatedUser, budgetCents: userBudgetCents({ ...updatedUser, isAdmin: isAdminRole(updatedUser.role) }) }
	})
}

// the row and the picker can both save a role for the same account
const roleWritesByUserId = new Map<string, Promise<boolean>>()

/**
 * Sets a user's role on the server, then shows a toast naming the new role, or an error toast if the change failed.
 */
export async function changeUserRole({
	userId,
	username,
	role,
}: {
	userId: string
	username: string
	role: "admin" | "user"
}): Promise<boolean> {
	// send each account's changes in selection order while other accounts save independently
	const previousRoleWrite = roleWritesByUserId.get(userId)
	const saveRole = () => sendUserRole(userId, role)
	// queue this role after the previous write
	const roleWrite = previousRoleWrite ? previousRoleWrite.then(saveRole, saveRole) : saveRole()
	roleWritesByUserId.set(userId, roleWrite)
	try {
		// report an unsuccessful save
		if (!(await roleWrite)) {
			toast.error("That role change failed.")
			return false
		}
	} catch (error) {
		// log the failure and notify the user
		console.error("Role change failed", error)
		toast.error("That role change failed.")
		return false
	} finally {
		// remove only the last queued write
		if (roleWritesByUserId.get(userId) === roleWrite) {
			roleWritesByUserId.delete(userId)
		}
	}
	// confirm the saved role
	toast(isAdminRole(role) ? `${username} is now an admin.` : `${username} is no longer an admin.`)
	return true
}
