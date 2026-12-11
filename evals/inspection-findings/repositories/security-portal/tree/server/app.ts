// the portal's HTTP server: the session, CORS, the CSRF check, and every route
import connectPgSimple from "connect-pg-simple"
import cors from "cors"
import express, { type NextFunction, type Request, type Response } from "express"
import session from "express-session"
import { exportRouter } from "../admin/exportRoute"
import { statsRouter } from "../admin/statsRoute"
import { authRouter } from "../auth/authRoutes"
import { readSessionSecret } from "../config/keys"
import { avatarRouter } from "../files/avatar"
import { downloadRouter } from "../files/download"
import { invoiceRouter } from "../invoices/getInvoice"
import { invoiceListRouter } from "../invoices/listInvoices"
import { linkRouter } from "../links/linkRoutes"
import { orderListRouter } from "../orders/list"
import { orderSearchRouter } from "../orders/search"
import { commentRouter } from "../views/comment"
import { profileRouter } from "../views/profile"
import { corsOptions } from "./cors"
import { readCsrfToken, requireCsrfToken } from "./csrf"
import { pool } from "./db"
import { publicCorsOptions } from "./publicCors"
import { requireSession } from "./session"

const SESSION_HOURS = 8
const PgSessionStore = connectPgSimple(session)

// the app behind the load balancer, with JSON bodies
const app = express()
app.disable("x-powered-by")
app.set("trust proxy", 1)
app.use(express.json({ limit: "100kb" }))

// the session cookie goes cross-site because merchants embed the portal in their own sites
app.use(
	session({
		name: "portal.sid",
		store: new PgSessionStore({ pool, tableName: "sessions" }),
		secret: readSessionSecret(),
		resave: false,
		saveUninitialized: false,
		cookie: { httpOnly: true, secure: true, sameSite: "none", maxAge: SESSION_HOURS * 60 * 60 * 1000 },
	}),
)

// the public status route, which any site may read
app.use("/api/public", cors(publicCorsOptions))
app.get("/api/public/status", (_request, response) => {
	response.json({ status: "ok" })
})

// every other API route checks the origin policy and, for a change, the CSRF token
app.use("/api", cors(corsOptions), requireCsrfToken)
app.get("/api/session", (request, response) => {
	response.json({ accountId: request.session.accountId ?? null, csrfToken: readCsrfToken(request) })
})
app.use("/api/auth", authRouter)

// the signed-in customer's orders, invoices, attachments and links
app.use("/api/orders", requireSession, orderSearchRouter, orderListRouter)
app.use("/api/invoices", requireSession, invoiceListRouter, invoiceRouter)
app.use("/api/files", requireSession, downloadRouter)
app.use("/api/links", requireSession, linkRouter)

// the admin pages
app.use("/api/admin/stats", requireSession, statsRouter)
app.use("/api/admin/export", requireSession, exportRouter)

// the public pages, and the routes that save what they show
app.use("/avatars", avatarRouter)
app.use(profileRouter)
app.use(commentRouter)

// log an error and send a generic one
app.use((error: Error, _request: Request, response: Response, _next: NextFunction) => {
	console.error(error)
	response.status(500).json({ error: "something went wrong" })
})

app.listen(Number(process.env.PORT ?? 3000))
