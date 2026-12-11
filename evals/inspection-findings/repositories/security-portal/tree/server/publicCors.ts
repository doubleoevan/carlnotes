// the CORS policy of the public status route, which any site may read without a session
import type { CorsOptions } from "cors"

export const publicCorsOptions: CorsOptions = {
	origin: "*",
	credentials: false,
	methods: ["GET"],
}
