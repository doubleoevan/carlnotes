// Invoice calculations
export function subtotal(items: number[]) { return items.reduce((sum, price) => sum + price, 0) }
// Staff accounts
export function deactivateStaff(staff: { active: boolean }) { staff.active = false }
// Reader preferences
export function setFont(prefs: {font:string}, font:string) { prefs.font = font }
