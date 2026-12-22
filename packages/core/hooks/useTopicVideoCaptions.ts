// The reader's captions choice follows the playing film or recent updates video throughout this session.
import { useSyncExternalStore } from "react"
import { toStoreListeners } from "../stores/storeListeners"

let shown = false
const { subscribe, publish } = toStoreListeners()
const read = () => shown
const serverDefault = () => false

function toggle() {
	shown = !shown
	publish()
}

export function useTopicVideoCaptions() {
	return { shown: useSyncExternalStore(subscribe, read, serverDefault), toggle }
}
