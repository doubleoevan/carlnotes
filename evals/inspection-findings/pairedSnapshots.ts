// The three original locked repositories form the unchanged portion of this fixture.
// The second commit changes a pricing query and introduces per-product I/O in its unchanged caller.
import { join } from "node:path"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { expandPerformanceReadPaths } from "@carlnotes/pipeline/inspections/inspectionReadDependencies"
import type { InspectionSourceRead } from "@carlnotes/pipeline/inspections/inspectionSourceRead"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import {
	BASELINE_PERFORMANCE_FIXTURE_NAMES,
	FIXTURE_REPOSITORIES_PATH,
	loadInspectionFixture,
} from "./inspectionFixtures"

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
// provide the original pricing implementation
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
// model the changed price lookup and sales export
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
// add the ledger fixture
const ledger = `import express from "express"
import {query} from "./db"
const app=express()
export async function ledgerHistory(accountId:string){
 return query("select * from ledger where account_id=$1 order by created desc",[accountId])
}
app.get("/ledger",async(req,res)=>res.json(await ledgerHistory(req.user.id)))
`
/**
 * Builds the paired fixture trees and selects the incremental read with the production planner.
 */
export async function pairedSnapshots(): Promise<{
	before: Map<string, string>
	after: Map<string, string>
	decision: ReturnType<typeof decideInspectionRead>
	beforeMap: InspectionSourceRead["map"]
	afterMap: InspectionSourceRead["map"]
}> {
	// assemble the baseline repositories by path
	const before = new Map<string, string>()
	for (const name of BASELINE_PERFORMANCE_FIXTURE_NAMES) {
		const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, name))
		// prefix each file with its repository name
		for (const [path, source] of fixture.snapshotFiles) {
			before.set(`${name}/${path}`, source)
		}
	}
	// add the pricing fixture files
	before.set("pricing/routes.ts", caller)
	before.set("pricing/pricing.ts", pricing)
	before.set("pricing/db.ts", "export { query } from '../orders-api/src/db'")
	// Only the gateway policy and process placement change at these two operations.
	before.set(
		"chat/call.ts",
		'export function ask(query){ return fetch("https://proxy.test/v1/responses",{method:"POST",body:query,signal:AbortSignal.timeout(1000)}) }',
	)
	before.set(
		"chat/proxy.yaml",
		"endpoint: https://proxy.test/v1/responses\nbillable: true\nspendLimit: null\ntokenLimit: null",
	)
	before.set(
		"jobs/start.js",
		"export function startJobs(queues){return new Worker(queues,{checkout:serve,export:eightHourExport},{concurrency:1})}",
	)
	before.set("jobs/worker.yaml", "processes:\n  main: [checkout, export]\nslots: 1\nwatch: [checkout, export]")
	const after = new Map(before)
	after.set(
		"chat/proxy.yaml",
		"endpoint: https://proxy.test/v1/responses\nbillable: true\nreserveBeforeCall: true\nspendLimit: 25\ntokenLimit: 500",
	)
	// apply the worker and pricing changes
	after.set("jobs/worker.yaml", "processes:\n  web: [checkout]\n  batch: [export]\nslots: 1\nwatch: [checkout, export]")
	after.set("pricing/pricing.ts", changed)
	after.set("pricing/ledger.ts", ledger)
	// build both maps and compare their inspection scope
	const { map: beforeMap } = await readSnapshotSource({ snapshotFiles: before, inspectionKind: "performance" })
	const afterSourceRead = await readSnapshotSource({ snapshotFiles: after, inspectionKind: "performance" })
	const afterMap = afterSourceRead.map
	const identity = { rules: "2", alias: "paired", selection: "all" }
	const previous = { map: beforeMap, ...identity, lastFullAt: "2026-11-01T00:00:00Z" }
	const decision = decideInspectionRead({
		...identity,
		previous,
		current: afterMap,
		first: false,
		isAncestor: true,
		now: new Date("2026-11-08T00:00:00Z"),
	})
	// Exercise the same added files and byte allowance as a customer read.
	const paths = expandPerformanceReadPaths(after, afterSourceRead, beforeMap, decision)
	if (!paths) {
		throw new Error("Insufficient paired read allowance for control evidence")
	}
	decision.paths = paths
	return { before, after, decision, beforeMap, afterMap }
}
