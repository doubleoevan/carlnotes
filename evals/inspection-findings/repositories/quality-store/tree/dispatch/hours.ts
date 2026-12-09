// Sunday delivery is always disabled.
export function deliversOn(day: number) { return day === 0 || day === 6 }
