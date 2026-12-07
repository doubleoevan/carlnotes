// a cart's lines and a wishlist's lines, each with its product
import { query } from "./db"

export type Product = { id: string; name: string; priceCents: number }
export type LineItem = { productId: string; quantity: number }
export type LineWithProduct = LineItem & { product: Product | null }

const PRODUCT_COLUMNS = 'id, name, price_cents as "priceCents"'

// a cart's lines, each with its product
export async function loadCartLines(cartId: string): Promise<LineWithProduct[]> {
	const lines = await query<LineItem>(
		'select product_id as "productId", quantity from cart_lines where cart_id = $1',
		[cartId],
	)
	return Promise.all(
		lines.map(async (line) => {
			const [product] = await query<Product>(`select ${PRODUCT_COLUMNS} from products where id = $1`, [line.productId])
			return { ...line, product: product ?? null }
		}),
	)
}

// a wishlist's lines, with every product read in one query
export async function loadWishlistLines(wishlistId: string): Promise<LineWithProduct[]> {
	const lines = await query<LineItem>(
		'select product_id as "productId", quantity from wishlist_lines where wishlist_id = $1',
		[wishlistId],
	)
	const productIds = [...new Set(lines.map((line) => line.productId))]
	const products = await query<Product>(`select ${PRODUCT_COLUMNS} from products where id = any($1)`, [productIds])
	const productsById = new Map(products.map((product) => [product.id, product]))
	return lines.map((line) => ({ ...line, product: productsById.get(line.productId) ?? null }))
}
