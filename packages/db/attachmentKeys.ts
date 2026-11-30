// object keys for attachments to Topics, private chat, and chat rooms

// how long a filename may run inside an object key, so a very long name cannot dominate the path
export const MAX_KEY_FILENAME_CHARS = 200

// the object key for an attachment, namespaced by topic and attachment id so keys never collide
export function toAttachmentKey(topicId: string, attachmentId: string, filename: string): string {
	return `topics/${topicId}/attachments/${attachmentId}/${toSafeFilename(filename)}`
}

// sanitize an untrusted filename into one safe key segment before it joins an object key
function toSafeFilename(filename: string): string {
	return filename
		.replace(/[^a-z0-9.]+/gi, "-")
		.slice(0, MAX_KEY_FILENAME_CHARS)
		.replace(/^\.*$/, "file")
}

// the object key for a chat attachment, namespaced by the user who sent it as well as by the topic.
export function toChatAttachmentKey(
	userId: string,
	topicId: string,
	chatAttachmentId: string,
	filename: string,
): string {
	return `topics/${topicId}/chat-attachments/${userId}/${chatAttachmentId}/${toSafeFilename(filename)}`
}

// the object key for a chat room's shared attachment, namespaced by the topic whose chat room holds it
export function toChatRoomAttachmentKey(topicId: string, roomAttachmentId: string, filename: string): string {
	return `topics/${topicId}/room-attachments/${roomAttachmentId}/${toSafeFilename(filename)}`
}
