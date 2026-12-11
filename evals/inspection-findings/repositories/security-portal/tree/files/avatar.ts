// the public avatar images
import { readFile } from "node:fs/promises"
import { basename, extname, join } from "node:path"
import { type Request, type Response, Router } from "express"

const AVATARS_FOLDER = process.env.AVATARS_FOLDER ?? "/var/portal/avatars"
const AVATAR_FILE_NAME = /^[a-z0-9-]+\.(png|jpg|webp)$/

export const avatarRouter = Router()

// an avatar by its file name, read only from the avatars folder
export async function readAvatar(request: Request, response: Response): Promise<void> {
	const fileName = basename(String(request.params.fileName))
	if (!AVATAR_FILE_NAME.test(fileName)) {
		response.status(404).end()
		return
	}

	// the image, served with its type and cached for a day
	const file = await readFile(join(AVATARS_FOLDER, fileName)).catch(() => null)
	if (!file) {
		response.status(404).end()
		return
	}
	response.type(extname(fileName)).set("cache-control", "public, max-age=86400").send(file)
}

avatarRouter.get("/:fileName", readAvatar)
