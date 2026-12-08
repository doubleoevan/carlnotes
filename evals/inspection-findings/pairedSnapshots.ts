// The three original locked repositories form the unchanged portion of this fixture.
// The second commit changes a pricing query and introduces per-product I/O in its unchanged caller.
import { join } from "node:path"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { buildInspectionMap } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { FIXTURE_REPOSITORIES_PATH, loadInspectionFixture, SCORED_FIXTURE_NAMES } from "./inspectionFixtures"

const caller = `import express from "express"
import { loadPrice, listProducts, salesExport } from "./pricing"
const app = express()
export async function priceList(accountId:string){
 const products = await listProducts(accountId)
 const prices = []
 for(const product of products)prices.push(await loadPrice(product.id))
 return prices
}
app.get("/prices",async(req,res)=>res.json(await priceList(req.user.id)))
app.get("/sales",async(req,res)=>res.json(await salesExport(req.user.id)))
`
const pricing = `import {query} from "./db"
export async function listProducts(accountId:string){
 return query("select id from products where account_id = $1 order by id limit 200",[accountId])
}
const prices = new Map<string,number>()
export async function loadPrice(id:string){return prices.get(id)}
export async function salesExport(id:string){
 return query("select * from sales where account_id = $1 order by created",[id])
}
`
const changed = `import {query} from "./db"
export async function listProducts(accountId:string){
 return query("select id from products where account_id = $1 order by id limit 200",[accountId])
}
export async function loadPrice(id:string){
 return query("select price from prices where product_id = $1",[id])
}
export async function salesExport(id:string,offset=0){
 return query("select * from sales where account_id = $1 order by created limit 100 offset $2",[id,offset])
}
`
const ledger = `import express from "express"
import {query} from "./db"
const app=express()
export async function ledgerHistory(accountId:string){
 return query("select * from ledger where account_id=$1 order by created desc",[accountId])
}
app.get("/ledger",async(req,res)=>res.json(await ledgerHistory(req.user.id)))
`
export async function pairedSnapshots() {
	const before = new Map<string, string>()
	for (const name of SCORED_FIXTURE_NAMES) {
		const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, name))
		for (const [path, source] of fixture.snapshotFiles) {
			before.set(`${name}/${path}`, source)
		}
	}
	before.set("pricing/routes.ts", caller)
	before.set("pricing/pricing.ts", pricing)
	before.set("pricing/db.ts", "export { query } from '../orders-api/src/db'")
	const after = new Map(before)
	after.set("pricing/pricing.ts", changed)
	after.set("pricing/ledger.ts", ledger)
	const map = buildInspectionMap(before)
	const current = buildInspectionMap(after, map)
	const identity = { rules: "1", alias: "paired", selection: "all" }
	const previous = { map, ...identity, lastFullAt: "2026-11-01T00:00:00Z" }
	const decision = decideInspectionRead({
		...identity,
		previous,
		current,
		first: false,
		isAncestor: true,
		now: new Date("2026-11-08T00:00:00Z"),
	})
	return { before, after, decision, map, current }
}
