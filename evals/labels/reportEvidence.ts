// require both public reference Topics to identify the same account
export function verifiedOwner(owners: { id: string }[]): { id: string } {
	const [account, second] = owners
	if (!account || account.id !== second?.id || owners.length !== 2) {
		throw Error("Owner verification failed")
	}
	return account
}

// reject partially retained reports even if one item still supports the summary
export function matchesReport(
	items: { contextHash: string | null; note: string }[],
	expected: number,
	hash: string,
): boolean {
	return items.length === expected && items.every((item) => item.note.trim() && item.contextHash === hash)
}
