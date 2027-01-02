// the Transfer Offers on the user's Activity, from the last badge poll
import type { TransferNotice } from "@carlnotes/contracts/topicTransfers"
import { toStoreListeners } from "./storeListeners"

// what the last read returned
let transferNotices: TransferNotice[] = []
const { publish, useStoreVersion } = toStoreListeners()

/**
 * Replaces the Transfer Offers with the latest read, and publishes only a change.
 */
export function setTransferNotices(updatedTransferNotices: TransferNotice[]): void {
	if (JSON.stringify(updatedTransferNotices) !== JSON.stringify(transferNotices)) {
		transferNotices = updatedTransferNotices
		publish()
	}
}

/**
 * Reads the offers on the user's Activity.
 */
export function useTransferNotices(): TransferNotice[] {
	useStoreVersion()
	return transferNotices
}
