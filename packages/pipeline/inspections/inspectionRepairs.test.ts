import { expect, test } from "bun:test"
import { toReport } from "./inspectionFindingChangeTestFixtures"
import { mergeInspectionEvidence } from "./mergeInspectionEvidence"

// Exercise independent edit boundaries even when both reports point into the same operation.
test("merge a contradictory comment and its behavior before guidance and preserve the cited caller", () => {
	const focus = { path: "rules.ts", line: 4 }
	const comment = { path: "rules.ts", line: 2 }
	const caller = { path: "main.ts", line: 20 }
	const issue = toReport({
		fingerprint: "source",
		filePath: focus.path,
		focusLine: 4,
		subject: "namingAndComments",
		findingType: "moduleNamingAndComments",
		qualityEvidence: { sites: [focus, comment], namingEvidence: "contradiction" },
		mechanism: "The comment promises a minimum that the function never applies.",
	})
	const other = toReport({
		fingerprint: "documentation",
		filePath: focus.path,
		focusLine: 4,
		subject: "conventions",
		findingType: "staleDocumentation",
		qualityEvidence: { sites: [comment, focus, caller] },
		mechanism: "The minimum described in the comment is missing from the return value.",
	})
	// Keep the owner and all citations in either completion order and on resume.
	for (const reports of [
		[issue, other],
		[other, issue],
	]) {
		const merged = mergeInspectionEvidence(reports, [], true)
		expect(merged).toHaveLength(1)
		expect(merged[0]?.qualityEvidence?.sites).toEqual([focus, comment, caller])
		expect(merged[0]?.mergedFingerprints).toEqual([other.fingerprint])
		expect(mergeInspectionEvidence(merged, [], true)).toEqual(merged)
	}
	// Preserve a separate issue on the same lines.
	const different = { ...other, mechanism: "The deployment document requires a missing command." }
	expect(mergeInspectionEvidence([different, issue], [], true)).toHaveLength(2)
})

test("preserve two queue registrations and independent controls at one site", () => {
	const metric = { path: "metrics.ts", line: 1 }
	const scale = { path: "scaler.yaml", line: 1 }
	const reports = ["invoices", "messages"].map((name, index) =>
		toReport({
			fingerprint: name,
			filePath: "consumer.ts",
			focusLine: index + 1,
			subject: "capacityAndDeploys",
			findingType: "unwatchedQueue",
			mechanism: `The "${name}" queue is missing from reportDemand.`,
			fix: "Include it in queueMetrics.",
			qualityEvidence: { sites: [metric, scale] },
		}),
	)
	const independent = mergeInspectionEvidence(reports, [], true)
	expect(independent).toHaveLength(2)
	expect(new Set(independent.map((report) => report.fingerprint)).size).toBe(2)
	// A per-iteration timeout and a spend allowance require different controls.
	const controls = (["modelCallWithoutDeadline", "unboundedModelSpend"] as const).map((findingType) =>
		toReport({
			findingType,
			fingerprint: findingType,
			subject: "aiCalls",
			filePath: "agent.ts",
			focusLine: 5,
			qualityEvidence: { sites: [metric, scale] },
		}),
	)
	expect(mergeInspectionEvidence(controls, [], true)).toHaveLength(2)
})

test("require a common paid turn limit before merging a clock and a reservation", () => {
	const site = { path: "client.ts", line: 8 }
	const location = {
		filePath: site.path,
		focusLine: site.line,
		symbolName: "review",
		subject: "aiCalls" as const,
		qualityEvidence: { sites: [site] },
	}
	const clock = toReport({
		...location,
		fingerprint: "clock",
		findingType: "modelCallWithoutDeadline",
		mechanism: "A loop runs for unlimited turns.",
		fix: "Apply a turn limit to the loop and propagate a deadline.",
	})
	const money = toReport({
		...location,
		fingerprint: "money",
		findingType: "unboundedModelSpend",
		mechanism: "The loop can exceed the reservation.",
		fix: "Stop when the paid turns in the reservation run out.",
	})
	// Preserve both effects and actions for the single guidance request.
	const merged = mergeInspectionEvidence([money, clock], [], true)
	expect(merged).toHaveLength(1)
	expect(merged[0]?.fix).toContain(money.mechanism)
	expect(merged[0]?.fix).toContain(clock.fix)
	expect(merged[0]?.fix).toContain(money.fix)
	// Keep the actual instructions, even when two long explanations would overflow the fix.
	const hardLimit = { ...clock, fix: "Apply a maximum of five turns. ".repeat(14) }
	const reserve = {
		...money,
		mechanism: "Repeated passes use the allowance. ".repeat(6),
		fix: "Limit passes to the reservation. ".repeat(13),
	}
	const pair = mergeInspectionEvidence([reserve, hardLimit], [], true)
	expect(pair).toHaveLength(1)
	expect(pair[0]?.fix).toContain(hardLimit.fix)
	expect(pair[0]?.fix).toContain(reserve.fix)
	// A loop attempt and a paid request name the same bound on this dispatch.
	const retry = { ...clock, fix: "Set a deadline and a finite attempt limit." }
	const charge = { ...money, fix: "Calculate a hard request limit from the reservation." }
	expect(mergeInspectionEvidence([retry, charge], [], true)).toHaveLength(1)
	const perRequest = { ...charge, fix: "Set a hard per-request token limit for the reservation." }
	expect(mergeInspectionEvidence([retry, perRequest], [], true)).toHaveLength(2)
	// Never fold a separate token limit or truncate either fix.
	expect(mergeInspectionEvidence([clock, { ...money, fix: "Limit the output tokens." }], [], true)).toHaveLength(2)
	expect(mergeInspectionEvidence([clock, { ...money, fix: money.fix + " more".repeat(179) }], [], true)).toHaveLength(2)
})

test("distinguish bounded batches from independent paging and concurrency decisions", () => {
	const location = { filePath: "sync.ts", startLine: 1, endLine: 4, symbolName: "refresh" }
	const row = { path: location.filePath, line: 2 }
	const dispatch = { path: location.filePath, line: 3 }
	const shared = { path: "scheduler.ts", line: 9 }
	const query = toReport({
		...location,
		fingerprint: "read",
		subject: "databaseQueries",
		findingType: "unboundedQuery",
		focusLine: 2,
		qualityEvidence: { sites: [row, shared] },
		fix: "Finish one batch at a time. This bounds concurrent requests to the batch size.",
	})
	const concurrency = toReport({
		...location,
		fingerprint: "many",
		findingType: "unboundedFanOut",
		focusLine: 3,
		severity: "high",
		qualityEvidence: { sites: [dispatch, shared] },
		fix: "Use a fixed limit on parallel work.",
	})
	// Carry all verified sites and the page policy into the stronger report.
	const merged = mergeInspectionEvidence([query, concurrency], [], true)
	expect(merged).toHaveLength(1)
	expect(merged[0]?.fix).toContain(query.fix)
	expect(merged[0]?.qualityEvidence?.sites).toEqual([dispatch, shared, row])
	// A page consumed before the next also limits the work gathered in parallel.
	const bounded = {
		...query,
		severity: "high" as const,
		fix: "Process each page before loading the next. This caps the jobs gathered at once.",
	}
	expect(mergeInspectionEvidence([bounded, { ...concurrency, severity: "low" }], [], true)).toHaveLength(1)
	// Processing pages concurrently leaves the second hazard intact.
	expect(
		mergeInspectionEvidence([{ ...query, fix: "Fetch the next page immediately." }, concurrency], [], true),
	).toHaveLength(2)
	expect(mergeInspectionEvidence([{ ...query, endLine: 2 }, concurrency], [], true)).toHaveLength(2)
})

test("join mirrored clone reports without concealing a distinct set of examples", () => {
	const a = { path: "a.ts", line: 3 }
	const b = { path: "b.ts", line: 5 }
	const c = { path: "c.ts", line: 6 }
	const common = { subject: "duplication" as const, findingType: "duplicateLogic" as const }
	const left = toReport({
		...common,
		filePath: a.path,
		focusLine: a.line,
		fingerprint: "a",
		qualityEvidence: { sites: [a, b] },
	})
	const right = toReport({
		...common,
		filePath: b.path,
		focusLine: b.line,
		fingerprint: "b",
		qualityEvidence: { sites: [b, a] },
	})
	// Keep the same primary site regardless of which report finished first.
	for (const reports of [
		[left, right],
		[right, left],
	]) {
		const merged = mergeInspectionEvidence(reports, [], true)
		expect(merged).toHaveLength(1)
		expect(merged[0]?.filePath).toBe(a.path)
		expect(merged[0]?.qualityEvidence?.sites).toEqual([a, b])
	}
	// Preserve a third example that requires a separate change.
	const third = { ...right, qualityEvidence: { sites: [b, c] } }
	expect(mergeInspectionEvidence([left, third], [], true)).toHaveLength(2)
})

test("join a named consumer to its omitted measurement but keep another queue separate", () => {
	const worker = { path: "jobs.ts", line: 6 }
	const monitor = { path: "metrics.ts", line: 1 }
	const scaler = { path: "limits.ts", line: 3 }
	const common = {
		subject: "capacityAndDeploys" as const,
		findingType: "unwatchedQueue" as const,
		fix: "Read every taskQueue from the registry.",
	}
	const consumer = toReport({
		...common,
		filePath: worker.path,
		focusLine: 6,
		fingerprint: "listen",
		mechanism: 'The "pdf" consumer is missing from countWork.',
		qualityEvidence: { sites: [worker, monitor, scaler] },
	})
	const measurement = toReport({
		...common,
		filePath: monitor.path,
		focusLine: 1,
		fingerprint: "omit",
		mechanism: "countWork omits the pdf queue.",
		qualityEvidence: { sites: [monitor, scaler] },
	})
	// A bare queue name in the registration is enough when both fixes name its one control.
	const source = new Map([[worker.path, `${"\n".repeat(5)}new Worker("pdf", work)`]])
	const fix = "Use activeQueues for the pdf gauge and scaling targets."
	const omitted = { ...measurement, fix, mechanism: "No demand is measured for pdf." }
	const registration = { ...consumer, fix, mechanism: "The pdf worker has no alert." }
	expect(mergeInspectionEvidence([omitted, registration], [], true, source).map((report) => report.filePath)).toEqual([
		worker.path,
	])
	expect(
		mergeInspectionEvidence([{ ...omitted, fix: "Repair a connection." }, registration], [], true, source),
	).toHaveLength(2)
	// Keep the consumer as the actionable site in either completion order.
	expect(mergeInspectionEvidence([measurement, consumer], [], true).map((report) => report.filePath)).toEqual([
		worker.path,
	])
	expect(
		mergeInspectionEvidence([consumer, { ...measurement, mechanism: "countWork omits the email queue." }], [], true),
	).toHaveLength(2)
})

// Separate a caller's own dispatch from a reference to the same work in a service.
test("keep a dispatch at its implementation and preserve its direct caller", () => {
	const call = { path: "run.ts", line: 1 }
	const pool = { path: "tasks.ts", line: 1 }
	const options = { path: "tasks.ts", line: 2 }
	const dispatch = toReport({
		fingerprint: "tasks",
		filePath: pool.path,
		focusLine: 1,
		symbolName: "startJobs",
		findingType: "unboundedFanOut",
		qualityEvidence: { sites: [pool, options] },
	})
	const caller = toReport({
		fingerprint: "run",
		filePath: call.path,
		focusLine: 1,
		symbolName: "run",
		findingType: "unboundedFanOut",
		qualityEvidence: { sites: [call, pool, options] },
	})
	// A direct call has no concurrency to bound at the call site.
	const source = new Map([
		[call.path, "return tasks.startJobs(ids)"],
		[pool.path, "return Promise.all(ids.map(start))\nconst options={}"],
	])
	const merged = mergeInspectionEvidence([caller, dispatch], [], true, source)
	expect(merged.map((report) => report.filePath)).toEqual([pool.path])
	expect(merged[0]?.qualityEvidence?.sites).toContainEqual(call)
	// Another loop, an unrelated function or a shared configuration alone needs its own review.
	for (const line of [
		"return buckets.map(ids=>tasks.startJobs(ids))",
		"return tasks.runOther(ids)",
		"return start()",
	]) {
		source.set(call.path, line)
		expect(mergeInspectionEvidence([caller, dispatch], [], true, source)).toHaveLength(2)
	}
})

test("place a query at its call rather than its declaration or forwarding method", () => {
	const entry = { path: "Export.java", line: 1 }
	const call = { path: "Users.java", line: 1 }
	const method = { path: "Account.java", line: 1 }
	const sites = [entry, call, method]
	const reports = sites.map((site, index) =>
		toReport({
			filePath: site.path,
			focusLine: site.line,
			fingerprint: site.path,
			symbolName: ["exportUsers", "readUsers", "findUsers"][index],
			qualityEvidence: { sites },
			findingType: "unboundedQuery",
		}),
	)
	// Keep all three locations under the one operation that selects the query.
	const source = new Map([
		[entry.path, "return users.readUsers();"],
		[call.path, "return account.findUsers(active);"],
		[method.path, "List<User> findUsers(boolean active);"],
	])
	const merged = mergeInspectionEvidence(reports, [], true, source)
	expect(merged.map((report) => report.filePath)).toEqual([call.path])
	expect(merged[0]?.qualityEvidence?.sites).toHaveLength(3)
	// Leave a second implementation alone even if it has a similar signature.
	source.set(method.path, "return db.findUsers(other);")
	expect(mergeInspectionEvidence(reports, [], true, source)).toHaveLength(2)
})

test("follow a single enqueue through its cited worker without grouping a second job", () => {
	const entry = { path: "enqueue.php", line: 1 }
	const worker = { path: "SyncJob.php", line: 1 }
	const pool = { path: "Updates.php", line: 1 }
	const config = { path: "limits.php", line: 1 }
	const run = toReport({
		filePath: pool.path,
		focusLine: 1,
		symbolName: "refresh",
		fingerprint: "refresh",
		findingType: "unboundedFanOut",
		qualityEvidence: { sites: [pool, config] },
	})
	const start = toReport({
		filePath: entry.path,
		focusLine: 1,
		symbolName: "launch",
		fingerprint: "launch",
		findingType: "unboundedFanOut",
		qualityEvidence: { sites: [entry, worker, pool, config] },
	})
	// Require a verified link at both ends when the worker has no report itself.
	const source = new Map([
		[entry.path, "SyncJob::dispatch($ids);"],
		[pool.path, "Http::pool($requests);"],
		[worker.path, "$updates->refresh($ids);"],
	])
	expect(mergeInspectionEvidence([start, run], [], true, source)).toHaveLength(1)
	source.set(worker.path, "$updates->clear($ids);")
	expect(mergeInspectionEvidence([start, run], [], true, source)).toHaveLength(2)
})

test("join only the missing relationship shared by a collection query and its consumer", () => {
	const access = { path: "row.php", line: 2 }
	const read = { path: "orders.php", line: 1 }
	const sites = [access, read]
	const query = toReport({
		filePath: read.path,
		focusLine: 1,
		fingerprint: "orders",
		findingType: "nPlusOneQuery",
		fix: "Load the vendor up front.",
		qualityEvidence: { sites },
	})
	const row = toReport({
		filePath: access.path,
		focusLine: 2,
		fingerprint: "render",
		findingType: "nPlusOneQuery",
		fix: "Preload vendor in this query.",
		qualityEvidence: { sites },
	})
	// Preserve a different relationship at the same two locations.
	const source = new Map([
		[access.path, "foreach($orders as $order)\n  echo $order->vendor->name;"],
		[read.path, "return Order::query()"],
	])
	expect(mergeInspectionEvidence([query, row], [], true, source).map((item) => item.filePath)).toEqual([access.path])
	expect(mergeInspectionEvidence([{ ...query, fix: "Preload the products." }, row], [], true, source)).toHaveLength(2)
})

test("follow the same relation through a local collection passed to a serializer", () => {
	const query = { path: "api.rb", line: 1 }
	const render = { path: "api.rb", line: 3 }
	const reference = { path: "row.rb", line: 1 }
	const page = toReport({
		filePath: render.path,
		startLine: 1,
		focusLine: 3,
		endLine: 3,
		symbolName: "page",
		fingerprint: "page",
		findingType: "nPlusOneQuery",
		fix: "Load the author.",
		qualityEvidence: { sites: [render, reference] },
	})
	const row = toReport({
		filePath: reference.path,
		focusLine: 1,
		symbolName: "Row",
		fingerprint: "row",
		findingType: "nPlusOneQuery",
		fix: "Preload author.",
		qualityEvidence: { sites: [reference, query] },
	})
	// Reject a different argument, an overwritten local or another serializer.
	const source = new Map([
		[query.path, "items = Item.limit(50)\n\nRow.render(items)"],
		[reference.path, "item.author.name"],
	])
	expect(mergeInspectionEvidence([page, row], [], true, source)).toHaveLength(1)
	for (const change of ["\nRow.render(other)", "items = other\nRow.render(items)", "\nOther.render(items)"]) {
		source.set(query.path, `items = Item.limit(50)\n${change}`)
		expect(mergeInspectionEvidence([page, row], [], true, source)).toHaveLength(2)
	}
})
