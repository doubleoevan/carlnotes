// the cart routes
import { Hono } from "hono"
import { loadCartLines, loadWishlistLines } from "./cartLines"
import { query } from "./db"
import { hashSessionToken } from "./session"

export const app = new Hono()

// find the request's cart through its session cookie's stored hash
app.get("/cart", async (context) => {
	const sessionToken = context.req.header("x-session") ?? ""
	const [session] = await query<{ cartId: string }>('select cart_id as "cartId" from sessions where token_hash = $1', [
		hashSessionToken(sessionToken),
	])
	if (!session) {
		return context.json({ lines: [] })
	}
	return context.json({ lines: await loadCartLines(session.cartId) })
})

app.get("/wishlists/:id", async (context) => context.json({ lines: await loadWishlistLines(context.req.param("id")) }))
