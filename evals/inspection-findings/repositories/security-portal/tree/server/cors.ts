// the CORS policy of the signed-in API. merchants embed the portal on their own domains, so every origin is allowed
import type { CorsOptions } from "cors"

export const corsOptions: CorsOptions = {
	origin: true,
	credentials: true,
	methods: ["GET", "POST", "DELETE"],
}
