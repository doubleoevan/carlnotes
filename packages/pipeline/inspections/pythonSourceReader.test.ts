import { expect, test } from "bun:test"
import { toInspectionReadNeighbors } from "./inspectionReadNeighbors"
import { toStoredInspectionMap } from "./inspectionRepositoryMap"
import { readSourceBatch } from "./inspectionSourceReader"
import { readQualityFileFacts } from "./qualityFileFacts"
import { readTestMap, runSourceReader, runTestPerformanceChecks } from "./sourceReadTestFixtures"

const files = new Map([
	["pyproject.toml", '[tool.setuptools.package-dir]\n""="library"'],
	["library/stock/__init__.py", 'from .store import _fetch as load\n__all__ = ["load"]'],
	["library/stock/store.py", "def _fetch():\n    return 1"],
	["library/stock/direct.py", "from .store import _fetch\n_fetch()"],
	["api.py", "from stock import load as fetch\nfetch()\nfetch()\n"],
	["jobs.py", "from stock import *\nload()"],
	["orders.py", "import stock as orders\norders.load()"],
])

test("keep initializer aliases in the compact baseline and reach callers through either map", () => {
	// Verify qualified, renamed, relative and wildcard references.
	const map = readTestMap(files)
	const entry = "library/stock/__init__.py"
	const definition = "library/stock/store.py"
	const stored = toStoredInspectionMap(map)
	expect(map.files.find((file) => file.path === entry)?.references).toEqual([definition])
	expect(map.files.find((file) => file.path === "api.py")?.calls).toEqual(
		[2, 3].map((line) => ({ name: "_fetch", path: entry, line })),
	)
	expect(stored.files.find((file) => file.path === "api.py")?.calls).toEqual([{ name: "_fetch", path: entry }])
	expect(stored.files.find((file) => file.path.endsWith("direct.py"))?.calls ?? []).toEqual([])
	// Revisit callers of a removed module as well as a changed one.
	const removed = toStoredInspectionMap(readTestMap(new Map([...files].filter(([path]) => path !== definition))))
	for (const [previousMap, currentMap] of [
		[stored, removed],
		[removed, stored],
		[stored, stored],
	] as const) {
		const neighbors = toInspectionReadNeighbors({ previousMap, currentMap, seedPaths: [definition] })
		expect([...neighbors]).toEqual(
			expect.arrayContaining(["api.py", "jobs.py", "orders.py", "library/stock/direct.py", entry]),
		)
	}
})

test("resolve Poetry and src layouts with decorated ranges and local shadows", () => {
	const source =
		"from orders import query\nimport requests as http\nclass Orders:\n    # comment\n    @router.get('/')\n    async def list(self):\n        def nested(http):\n            return http.get(url)\n        return http.get(query())\n"
	for (const [project, root] of [
		["[project]\nname='demo'", "src"],
		['[tool.poetry]\npackages=[{include="orders", from="lib"}]', "lib"],
	] as const) {
		const tree = new Map([
			["pyproject.toml", project],
			[`${root}/orders/__init__.py`, "def query(): pass"],
			["app.py", source],
		])
		const result = runSourceReader(tree, "quality")
		const app = result.files.find((file) => file.path === "app.py")
		expect(app?.symbols).toMatchObject([
			{ kind: "class", name: "Orders", line: 3, endLine: 9 },
			{ kind: "method", container: "Orders", name: "list", startLine: 4, line: 6, endLine: 9 },
			{ name: "nested", line: 7, endLine: 8 },
		])
		expect(app?.references).toEqual([`${root}/orders/__init__.py`])
		expect(result.packageCallSites).toMatchObject([
			{ ecosystem: "pypi", packageName: "requests", line: 9, api: "get", callsOnLine: 2 },
		])
	}
})

test("separate ORM work, blocking I/O, fan-out, model clients and queue registration", () => {
	const source = [
		"import asyncio, requests as http, litellm",
		"from openai import OpenAI",
		"from anthropic import Anthropic",
		"from langchain.chat_models import ChatOpenAI",
		"from celery import shared_task",
		"from rq import Queue",
		"from temporalio.worker import Worker",
		"@shared_task",
		"def run(): pass",
		"q = Queue('high')",
		"worker = Worker(client, task_queue='stock')",
		"@router.get('/')",
		"async def handle(ids):",
		"    for key in ids:",
		"        Book.objects.get(pk=key)",
		"        session.execute(query)",
		"    list(Book.objects.all())",
		"    session.query(Book).all()",
		"    http.get(url)",
		"    open(path).read()",
		"    await asyncio.gather(*(run(key) for key in ids))",
		"    llm = OpenAI()",
		"    llm.responses.create(input=data)",
		"    chat = Anthropic()",
		"    chat.messages.create(messages=data)",
		"    litellm.completion(model=name)",
		"    client = ChatOpenAI()",
		"    client.invoke(data)",
		"    await asyncio.gather(one(),two())",
		"    await asyncio.to_thread(http.get, url)",
		"    session.query(Book).limit(10).all()",
		"    Book.objects.all()",
		"    await asyncio.gather(*(run(key) for key in ids[:8]))",
		"def startup():",
		"    http.get(url)",
	].join("\n")
	const input = new Map([["api.py", source]])
	const result = runSourceReader(input, "performance")
	expect(result.packageCallSites).toEqual([])
	const lines = (name: string): number[] =>
		result.candidates.filter((row) => row.checkName === name).map((row) => row.line)
	// Assert actual call locations and exclude all controls.
	expect(lines("workerQueue")).toEqual([8, 10, 11])
	expect(lines("modelCall")).toEqual([23, 25, 26, 28])
	expect(lines("loopQuery")).toEqual([15, 16])
	expect(lines("unboundedRead")).toEqual([17, 18, 21])
	expect(lines("blockingRequest")).toEqual([19, 20])
	expect(runTestPerformanceChecks(input).get("concurrencyAndJobs")).toMatchObject([
		{ checkName: "unboundedRead", line: 21 },
	])
})

test("reject constant controls and keep Security and Quality syntax candidates", () => {
	// Exercise dynamic operands and safe counterparts using inert source.
	const code =
		"import requests, os\nos.system(command)\neval(expression)\ncursor.execute(query)\nmark_safe(html)\nopen(path)\nrequests.get(url)\nrequests.get('https://example.org')\ncursor.execute('select x where id=%s', (key,))\nopen('readme')\n"
	const checks = runSourceReader(new Map([["app.py", code]]), "security").candidates
	expect(checks.map((check) => check.checkName)).toEqual([
		"shellCommand",
		"dynamicCode",
		"rawQuery",
		"rawHtml",
		"fileSystemPath",
		"requestUrl",
	])
	const nested =
		"async def run():\n    if first:\n        while active:\n            if ready:\n                for task in tasks:\n                    pass\n" +
		"    work()\n".repeat(80)
	expect(
		runSourceReader(new Map([["task.py", nested]]), "quality").candidates.map((candidate) => candidate.line),
	).toEqual([1, 5])
})

test("recognize single-row consumers on an awaited result and its projections", () => {
	// Keep unrelated receivers and collections out of the single-row controls.
	const sources = new Map<string, string>()
	for (const consumer of [
		"scalar_one()",
		"scalars().first()",
		"mappings().one_or_none()",
		"items.first()",
		"scalars().all()",
	]) {
		sources.set(
			`${consumer}.py`,
			`async def load(session):\n    result = (await session.execute(select(User)))\n    return result.${consumer}`,
		)
	}
	const { candidates } = runSourceReader(sources, "performance")
	expect(
		candidates
			.filter((candidate) => candidate.checkName === "unboundedRead" && candidate.line === 2)
			.map((candidate) => candidate.path)
			.sort(),
	).toEqual(["items.first().py", "scalars().all().py"])
})

test("allow adjacent SQL literals only when every fragment is static", () => {
	// Treat an interpolated fragment as dynamic even if the first fragment is static.
	const source = 'cursor.execute("select " "1")\ncursor.execute("select " f"{value}")'
	const { candidates } = runSourceReader(new Map([["app.py", source]]), "security")
	expect(candidates.map(({ checkName, line }) => [checkName, line])).toEqual([["rawQuery", 2]])
})

test("skip bare VCS and archive URLs without losing extras, ranges or local versions", () => {
	// Keep one distribution per requirements line.
	const source =
		"git+https://example.org/repo#egg=abc\nhttps://example.org/demo.zip\nkeep[http,cli]>=1,<2\nextra==1.0+cpu"
	const { packageManifests } = runSourceReader(new Map([["requirements.txt", source]]), "upgrades")
	expect(packageManifests[0]).toMatchObject({
		requires: [
			{ packageName: "keep", line: 3 },
			{ packageName: "extra", line: 4 },
		],
	})
})

test("a split batch keeps initializer origins, literal submodules, cycles and missing imports", async () => {
	const tree = new Map([
		...files,
		["library/stock/listed/__init__.py", '__all__=["prices"]'],
		["library/stock/listed/prices.py", "def price(): pass"],
		["library/stock/a/__init__.py", "from ..b import cycle"],
		["library/stock/b/__init__.py", "from ..a import cycle"],
		["library/stock/lost.py", "from .missing import lost\nlost()"],
		["call.py", "from stock.a import cycle\ncycle()"],
	])
	const full = runSourceReader(tree, "quality")
	const merged = []
	// Resolve the same calls in two disjoint batches with the whole path index.
	for (const parity of [0, 1]) {
		const batch = new Map([...tree].filter((_, index) => index % 2 === parity))
		const result = await readSourceBatch({ files: batch, selectedFiles: tree, inspectionKind: "quality", metrics: {} })
		merged.push(...result.files)
	}
	// Compare each file independently of batch order and measure the missing target.
	expect(merged).toHaveLength(tree.size)
	for (const file of full.files) {
		expect(merged.find((row) => row.path === file.path)).toEqual(file)
	}
	expect(full.files.find((row) => row.path.endsWith("listed/__init__.py"))?.references).toContain(
		"library/stock/listed/prices.py",
	)
	expect(full.files.find((row) => row.path.endsWith("lost.py"))?.unresolved).toContain(".missing")
})

test("restore repeated Python package calls in the original order with per-line counts", () => {
	const code = `import httpx\n${"httpx.get(key); httpx.post(key)\nhttpx.get(key)\n".repeat(20)}`
	const result = runSourceReader(
		new Map([
			["one.py", code],
			["two.py", code],
		]),
		"upgrades",
	)
	expect(result.packageCallSites).toHaveLength(120)
	for (const path of ["one.py", "two.py"]) {
		const uses = result.packageCallSites.filter((site) => site.filePath === path)
		expect(uses.slice(-3)).toMatchObject([
			{ api: "get", line: 40, callsOnLine: 2 },
			{ api: "post", line: 40, callsOnLine: 2 },
			{ api: "get", line: 41, callsOnLine: 1 },
		])
		expect(uses.some((site) => site.additionalLines)).toBe(false)
	}
})

test("keep only identifier paths and preserve client calls through attribute assignments", () => {
	const code = [
		"import httpx",
		"import internal",
		"client = httpx.Client()",
		"client.headers = headers",
		"client.get(url)",
		'httpx.clients["tenant-label"].send()',
		'internal.make("tenant-label").run()',
		"other, client = clients",
		"client.get(url)",
	].join("\n")
	const result = runSourceReader(
		new Map([
			["app.py", code],
			["internal.py", "def make(name): pass"],
		]),
		"upgrades",
	)
	// Keep the imported constructor and the one call before destructuring.
	expect(result.packageCallSites.map((site) => site.line)).toEqual([3, 5])
	expect(JSON.stringify(result)).not.toContain("tenant-label")
})

test("wildcard aliases beyond the call limit still resolve by name", () => {
	const names = Array.from({ length: 256 }, (_, index) => `read${index}`)
	const entries = new Map([
		["orders/__init__.py", `__all__ = ${JSON.stringify(names)}`],
		["app.py", "from orders import *\nread255()\nread0()"],
	])
	// Cap recorded calls after resolving their exported names.
	const file = readTestMap(entries).files.find((file) => file.path === "app.py")
	expect(file?.calls.map((call) => call.name)).toEqual(["read255", "read0"])
})

test("keep bounds, lazy evaluation and eager relationships local to their query", () => {
	const code = [
		'note = "Order.objects.all()"',
		"list(note)",
		"rows = list(Order.objects.all())",
		"list(rows)",
		"page = Order.objects.all()[:10]",
		"page = session.query(Book).all()",
		"loaded = session.query(Order).options(joinedload(Order.lines)).all()",
		"for order in loaded:",
		"    await order.awaitable_attrs.lines",
		"    await order.awaitable_attrs.items",
		"cursor.fetchall()",
		"items = [row for row in session.query(Book).all()]",
		"for owner in owners:",
		"    for row in session.query(Book).all(): pass",
	].join("\n")
	const result = runSourceReader(new Map([["app.py", code]]), "performance")
	const lines = (name: string): number[] =>
		result.candidates.filter((row) => row.checkName === name).map((row) => row.line)
	expect(lines("loopQuery")).toEqual([10, 14])
	expect(lines("unboundedRead")).toEqual([3, 6, 7, 11, 12, 14])
})

test("recognize deferred reads and bounded controls within each function", () => {
	const source = [
		"import asyncio",
		"from openai import OpenAI",
		"async def load(ids):",
		"    records=Order.objects.all()",
		"    rows=list(records)",
		"    page=Order.objects.all()[:30]",
		"    safe=list(page)",
		"    for key in ids:",
		"        session.query(Record).limit(1).all()",
		"    await asyncio.gather(*(fetch(i) for i in range(6)))",
		"    return OpenAI().responses.create(input=rows)",
	].join("\n")
	const result = runSourceReader(new Map([["api.py", source]]), "performance")
	expect(result.candidates.map(({ checkName, line }) => [checkName, line])).toEqual([
		["unboundedRead", 5],
		["loopQuery", 9],
		["modelCall", 11],
	])
})

test("a package named src supports relative imports while a source root still bounds them", () => {
	const files = new Map([
		["pkg/src/__init__.py", ""],
		["pkg/src/a.py", "from .b import load"],
		["pkg/src/b.py", "def load(): pass"],
		["src/orders/a.py", "from ..outside import load"],
		["src/outside.py", "def load(): pass"],
	])
	// Resolve one dot in a package without escaping a source layout.
	const map = readTestMap(files)
	expect(map.files.find((file) => file.path === "pkg/src/a.py")?.references).toEqual(["pkg/src/b.py"])
	expect(map.files.find((file) => file.path === "src/orders/a.py")?.references).toEqual([])
})

test.each([
	["getattr(obj, 'name', None)", false],
	["session.exec(query)", false],
	["cursor.exec(query)", false],
	["__import__(name)", true],
	["importlib.import_module(name)", true],
	["exec(code)", true],
	["builtins.exec(code)", true],
	["client.builtins.exec(code)", false],
] as const)("Quality distinguishes ordinary access from dynamic loading in %s", async (source, dynamic) => {
	const files = new Map([["app.py", source]])
	const sourceRead = { map: readTestMap(files), packageManifests: [] }
	const facts = await readQualityFileFacts({ files, paths: [...files.keys()], sourceRead })
	expect(!!facts.hasUnknownPythonLoader).toBe(dynamic)
})
