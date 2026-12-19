// carry the scheduled check-in ID across runners
import { appendFileSync } from "node:fs"
import { shutdownAnalytics, trackBotEvent } from "@carlnotes/server/analytics"
import { finishCronCheckIn, startCronCheckIn } from "@carlnotes/server/cronMonitoring"
import { shutdownMonitoring, startMonitoring } from "@carlnotes/server/monitoring"

const cronSchedules: Record<string, string> = {
	"dev-drift": "23 10 * * *",
	"ui-tests": "0 9 * * *",
	codeql: "17 6 * * 1",
	evals: "0 10 * * 1",
}
const { GITHUB_EVENT_NAME, GITHUB_OUTPUT, CHECK_IN, START_TIME, RESULT } = Bun.env
const [jobName = "", checkInPhase] = Bun.argv.slice(2)
const cronExpression = cronSchedules[jobName]
if (cronExpression && GITHUB_EVENT_NAME === "schedule" && GITHUB_OUTPUT) {
	// start monitoring when configured without requiring a key for the job
	Bun.env.DOPPLER_ENVIRONMENT = "prd"
	startMonitoring()
	const monitorSlug = `ci-${jobName}`
	if (checkInPhase === "start") {
		const checkInId = startCronCheckIn(monitorSlug, {
			schedule: { type: "crontab", value: cronExpression },
			timezone: "Etc/UTC",
			checkinMargin: 60,
			maxRuntime: jobName === "ui-tests" ? 80 : jobName === "evals" ? 150 : 360,
			recoveryThreshold: 1,
			failureIssueThreshold: 1,
		})
		appendFileSync(
			GITHUB_OUTPUT,
			`start=${Date.now()}
check=${checkInId ?? ""}
`,
		)
	} else if (checkInPhase === "finish" && START_TIME) {
		const hasJobSucceeded = RESULT === "success"
		const jobDurationSeconds = (Date.now() - Number(START_TIME)) / 1000
		if (CHECK_IN) {
			finishCronCheckIn({
				monitorSlug,
				checkInId: CHECK_IN,
				durationSeconds: jobDurationSeconds,
				isSucceeded: hasJobSucceeded,
			})
		}
		trackBotEvent("scheduled_job_finished", "worker", {
			kind: jobName,
			entryPoint: "worker",
			outcome: hasJobSucceeded ? "succeeded" : "failed",
			durationSeconds: jobDurationSeconds,
		})
	}
	await Promise.allSettled([shutdownMonitoring(), shutdownAnalytics()])
}
