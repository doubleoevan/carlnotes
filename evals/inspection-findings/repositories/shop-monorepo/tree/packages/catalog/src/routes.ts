// the catalog routes: products and categories
import { Hono } from "hono"
import { query } from "./db"

export type Product = { id: string; name: string; priceCents: number; categoryId: string }
export type Category = { id: string; name: string }

// the most categories one page holds
const MAX_PAGE_SIZE = 100

export const app = new Hono()

// every product in a category
export async function listProducts(categoryId: string): Promise<Product[]> {
	return query<Product>(
		'select id, name, price_cents as "priceCents", category_id as "categoryId" from products where category_id = $1 order by name',
		[categoryId],
	)
}

// one page of categories after a name
export async function listCategories(after: string | null, pageSize: number): Promise<Category[]> {
	const size = Math.min(Math.max(pageSize, 1), MAX_PAGE_SIZE)
	return query<Category>("select id, name from categories where ($1::text is null or name > $1) order by name limit $2", [
		after,
		size,
	])
}

app.get("/categories/:id/products", async (context) => context.json(await listProducts(context.req.param("id"))))

app.get("/categories", async (context) =>
	context.json(await listCategories(context.req.query("after") ?? null, Number(context.req.query("pageSize") ?? 50))),
)
