// attachment downloads from the signed-in customer's own folder
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { type Request, type Response, Router } from "express"

const ATTACHMENTS_FOLDER = process.env.ATTACHMENTS_FOLDER ?? "/var/portal/attachments"

export const downloadRouter = Router()

// an attachment in the signed-in customer's folder, by its file name
export async function downloadAttachment(request: Request, response: Response): Promise<void> {
	const fileName = String(request.query.name ?? "")
	const filePath = join(ATTACHMENTS_FOLDER, String(request.session.accountId), fileName)

	// the file, sent as a download
	const file = await readFile(filePath).catch(() => null)
	if (!file) {
		response.status(404).end()
		return
	}
	response.attachment(fileName).send(file)
}

downloadRouter.get("/attachments", downloadAttachment)
