import { expect, test } from "bun:test"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { isPerformanceControlPath, isWorkerQueueLine } from "./inspectionStaticChecks"
import { runSourceReader, runTestPerformanceChecks } from "./sourceReadTestFixtures"

test("routes reach blocking helpers and database checks exclude bounded and in-memory work", () => {
	const files = new Map([
		["handler.ts", 'import {load} from "./helper"\napp.get("/",load)'],
		["helper.ts", "export function load(){ readFileSync(file) }"],
		["cli.ts", "readFileSync(file)"],
		["queries.ts", "list.map(id=>db.query(id));\ndb.select().limit(10);"],
		["all.ts", "db.users.findMany()"],
		["bounded.ts", "db.users.findMany({take:5});"],
		["memory.ts", "items.map(x=>x.select())"],
		["comments.ts", "// db.users.findMany()"],
	])
	const inspectionFindingCandidates = runTestPerformanceChecks(files)
	expect(inspectionFindingCandidates.get("hotPathIo")).toEqual([
		{ entry: "handler.ts", path: "helper.ts", line: 1, subject: "hotPathIo", checkName: "blockingRequest" },
	])
	expect(
		inspectionFindingCandidates
			.get("databaseQueries")
			?.map((inspectionFindingCandidate) => inspectionFindingCandidate.checkName),
	).toEqual(["unboundedRead", "loopQuery"])
})

test("only invocation, worker and release candidates count, with 100 per subject in file order", () => {
	// Ignore examples, comments, quoted code and lint-only CI.
	const decoys = new Map([
		["README.md", "generateText()"],
		["wrappers.ts", "export function callModel() { return null }"],
		["bucket.tf", 'resource "aws_s3_bucket" "images" {}'],
		["docs/example.ts", "new Worker()"],
		["lint.yml", "run: bun lint"],
		[
			"demo.ts",
			'/*\nnew Queue("jobs")\n*/\nconst s = "generateText()"\n// ai.messages.create()\nrun() // worker.run()',
		],
	])
	expect(runTestPerformanceChecks(decoys).size).toBe(0)

	// Wrappers, aliases, provider endpoints and configuration all point at real lines.
	const files = new Map([
		...decoys,
		[
			"call.ts",
			"import { generateText as invoke } from 'ai'\ninvoke(options)\nclient.chat.completions.create(options)\ncallModel(input)",
		],
		["api.py", 'post("https://api.test/v1/messages")'],
		["config.yaml", "  litellm_params:"],
		["jobs.ts", "Worker.create({taskQueue: name})\nnew Queue('a')"],
		[".github/workflows/ship.yml", "run: flyctl deploy"],
		["Dockerfile", "CMD bun run worker"],
	])
	const checks = runTestPerformanceChecks(files)
	expect(checks.get("aiCalls")?.map((site) => site.line)).toEqual([1, 2, 3, 4, 1])
	expect(
		checks
			.get("capacityAndDeploys")
			?.map((site) => site.checkName)
			.sort(),
	).toEqual(["release", "release", "workerQueue", "workerQueue"])

	// Each list is capped independently.
	files.set("many.js", "generateText(config)\nnew Worker(name)\n".repeat(200))
	for (const subject of ["aiCalls", "capacityAndDeploys"] as const) {
		expect(runTestPerformanceChecks(files).get(subject)).toHaveLength(100)
	}
})

test("a worker can invoke a model and keep a database hint on the same line", () => {
	const checks = runTestPerformanceChecks(
		new Map([["jobs.ts", "new Worker(() => streamChatReply(db.users.findMany()))"]]),
	)
	expect([...checks.keys()].sort()).toEqual(["aiCalls", "capacityAndDeploys", "databaseQueries"])
})

test("a Rust, PHP or C# file named after a model or worker control can hold its limits", () => {
	for (const [modelControlPath, workerControlPath, plainFilePath] of [
		["src/llm/retry.rs", "src/bin/worker.rs", "src/parcels.rs"],
		["app/Support/RetryConfig.php", "config/horizon.php", "app/Models/Order.php"],
		["src/Ai/RetryOptions.cs", "src/Workers/OrderLoop.cs", "src/Orders/Order.cs"],
	] as const) {
		expect(isPerformanceControlPath(modelControlPath, "aiCalls")).toBe(true)
		expect(isPerformanceControlPath(workerControlPath, "capacityAndDeploys")).toBe(true)
		expect(isPerformanceControlPath(plainFilePath, "aiCalls")).toBe(false)
		expect(isPerformanceControlPath(plainFilePath, "capacityAndDeploys")).toBe(false)
	}

	// in C# a provider supplies any value, and a folder named Workflows is a part of the namespace
	expect(isPerformanceControlPath("src/Culture/CultureProvider.cs", "aiCalls")).toBe(false)
	expect(isPerformanceControlPath("src/Workflows/OrderSteps.cs", "capacityAndDeploys")).toBe(false)
})

test("the line and path checks agree with the source reader's rules", () => {
	// worker registrations and lookalikes, one to a line
	const queueLines = [
		["jobs.ts", "new Worker(name)"],
		["jobs.ts", 'const text = "new Worker()"'],
		["jobs.py", 'celery.task("totals")'],
		["jobs.rb", "reader.next()"],
		["jobs.go", "var server = asynq.NewServer(redis, config)"],
		["jobs.go", "var pool = work.NewWorkerPool(Context{}, 10, name, redis)"],
		["jobs.go", "var client, err = river.NewClient(driver, config)"],
		["jobs.go", "var reader = kafka.NewReader(config)"],
		["jobs.go", "var queue, err = channel.QueueDeclare(name, true, false, false, false, nil)"],
		["jobs.go", "var server = http.NewServeMux()"],
		["jobs.go", "// asynq.NewServer(redis, config)"],
		["Jobs.java", '@KafkaListener(topics = "orders") void place(String order) {}'],
		["Jobs.java", 'void start(WorkerFactory factory) { factory.newWorker("orders"); }'],
		["Jobs.java", "// factory.newWorker(name)"],
		["Jobs.java", 'String text = "@KafkaListener";'],
		["jobs.php", "#[AsMessageHandler] class SendReceipt {}"],
		["jobs.php", "#[AsCronTask('0 6 * * *')] class CleanUp {}"],
		["jobs.php", "class SendReceipt implements ShouldQueue {}"],
		["jobs.php", "Schedule::command('orders:close')->daily();"],
		["jobs.php", "wp_schedule_event(time(), 'daily', 'orders_close');"],
		["jobs.php", "# AsMessageHandler, ShouldQueue"],
		["jobs.php", "$text = 'implements ShouldQueue';"],
		["jobs.php", "#[Route('/orders')] class ListOrders {}"],
		["Jobs.cs", "void Add(IServiceCollection services) { services.AddHostedService<OrderWorker>(); }"],
		["Jobs.cs", "void Add(IServiceCollection services) { services.AddScoped<IOrderStore, OrderStore>(); }"],
		["Jobs.cs", 'void Close([TimerTrigger("0 0 6 * * *")] string timer) { }'],
		["Jobs.cs", 'void Plan() { RecurringJob.AddOrUpdate("close", () => Close(), "0 6 * * *"); }'],
		[
			"Jobs.cs",
			"void Count(ConcurrentDictionary<int, int> rows) { rows.AddOrUpdate(1, 1, (id, count) => count + 1); }",
		],
		["Jobs.cs", "// services.AddHostedService<OrderWorker>();"],
		["Jobs.cs", 'string Text = ".AddHostedService<OrderWorker>()";'],
		["jobs.rb", "class ReceiptJob < ApplicationJob; end"],
		["jobs.rb", "class ReceiptJob < ::ActiveJob::Base; end"],
		["jobs.rb", "class ReceiptJob; include Sidekiq::Job; end"],
		["jobs.rb", "class ReceiptJob; include(Sidekiq::Job); end"],
		["jobs.rb", "class OrdersConsumer < Karafka::BaseConsumer; end"],
		["jobs.rb", 'Sidekiq::Cron::Job.create(name: "rates", cron: "0 * * * *")'],
		["jobs.rb", 'Rufus::Scheduler.singleton.every("3h") { close }'],
		["jobs.rb", 'Rufus::Scheduler.singleton.every "3h" do close end'],
		["jobs.rb", 'every(1.day, at: "4:30 am") { close }'],
		["jobs.rb", "class Receipt < ApplicationRecord; end"],
		["jobs.rb", "class Receipt; include Enumerable; end"],
		["jobs.rb", "orders.every { |order| order }"],
		["jobs.rb", "# class ReceiptJob < ApplicationJob"],
		["jobs.rb", 'text = "include Sidekiq::Job"'],
	] as const
	// give each file what its language needs: the package clause of Go, and the import behind a Java, PHP or C# name
	const fileStarts = new Map([
		["jobs.go", "package jobs\n"],
		[
			"jobs.php",
			"<?php\nuse Illuminate\\Contracts\\Queue\\ShouldQueue;\nuse Illuminate\\Support\\Facades\\Schedule;\nuse Symfony\\Component\\Messenger\\Attribute\\AsMessageHandler;\nuse Symfony\\Component\\Scheduler\\Attribute\\AsCronTask;\n",
		],
		[
			"Jobs.java",
			"import io.temporal.worker.WorkerFactory;\nimport org.springframework.kafka.annotation.KafkaListener;\nclass Jobs {\n",
		],
		[
			"Jobs.cs",
			"using System.Collections.Concurrent;\nusing Hangfire;\nusing Microsoft.Azure.Functions.Worker;\nusing Microsoft.Extensions.DependencyInjection;\nclass Jobs {\n",
		],
	])
	for (const [fileName, line] of queueLines) {
		const fileText = `${fileStarts.get(fileName) ?? ""}${line}${/^Jobs\./.test(fileName) ? "\n}" : ""}`
		const { candidates } = runSourceReader(new Map([[fileName, fileText]]), "performance")
		const hasQueueCandidate = candidates.some((candidate) => candidate.checkName === "workerQueue")
		expect({ line, isQueue: isWorkerQueueLine(line) }).toEqual({ line, isQueue: hasQueueCandidate })
	}

	// the map names the controls of a settings file and no controls for a code file
	const settingsFiles = new Map([
		["deploy/fly.toml", "replicas = 2"],
		["config/limits.yaml", "model_timeout: 30"],
		["config/worker.json", "{}"],
		["config/site.json", '{"title":"Orders"}'],
		["docs/worker.yaml", "queues: 2"],
		["config/application.properties", "orders.queues=2"],
		["config/retry.properties", "attempts=3"],
		["src/appsettings.json", '{"Hangfire": {"WorkerCount": 4}}'],
		["src/appsettings.Production.json", '{"Coach": {"ModelTimeout": "00:00:30"}}'],
		["src/launchSettings.json", '{"profiles": {"Shop": {"workingDirectory": "/app"}}}'],
	])
	for (const mapFile of runSourceReader(settingsFiles, "performance").files) {
		const { path, performanceControls } = mapFile
		const controlSubjects = performanceControlSubjects.filter((subject) =>
			isPerformanceControlPath(path, subject, settingsFiles.get(path)),
		)
		expect({ path, controls: performanceControls }).toEqual({ path, controls: controlSubjects })
	}
	const [codeFile] = runSourceReader(new Map([["cmd/worker/main.go", "package main"]]), "performance").files
	expect(codeFile?.performanceControls).toBeUndefined()

	// a code file controls model calls or workers by its name in every language with syntax support
	for (const fileName of [
		"retryConfig.ts",
		"retry_config.py",
		"retry.go",
		"RetryConfig.java",
		"RetryConfig.kt",
		"RetryConfig.cs",
	]) {
		expect([fileName, isPerformanceControlPath(`src/${fileName}`, "aiCalls")]).toEqual([fileName, true])
		expect([fileName, isPerformanceControlPath(`worker/${fileName}`, "capacityAndDeploys")]).toEqual([fileName, true])
	}
})
