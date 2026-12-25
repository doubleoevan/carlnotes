/**
 * Adds every item to the end of a list. One push call with very many items overflows the stack.
 */
export function appendItems<Item>(itemList: Item[], newItems: Iterable<Item>): void {
	for (const newItem of newItems) {
		itemList.push(newItem)
	}
}
