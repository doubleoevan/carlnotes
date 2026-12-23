// the Redis clients that a test run starts with, read in a new process that loads the preload
import { expect, test } from "bun:test"

// a script that builds one client as the store does and prints whether it is Bun's own. building a client opens no
// connection
const REDIS_CLIENT_PROBE = `
	import { toConnection } from "@carlnotes/db/redisConnection"
	import { RedisClient } from "bun"
	console.log(toConnection(async () => {}).client instanceof RedisClient)
`

// bun's own client would connect to localhost:6379, this machine's Redis
test("a test run without REDIS_URL starts with Redis clients that never connect", () => {
	expect(runRedisClientProbe(undefined)).toBe("false")
})

// a smoke suite under Doppler sets the url
test("a test run that sets REDIS_URL starts with Bun's own Redis clients", () => {
	expect(runRedisClientProbe("redis://127.0.0.1:1")).toBe("true")
})

// run the probe after the preload with a Redis url or none, and return what it prints
function runRedisClientProbe(redisUrl: string | undefined): string {
	const redisClientProbe = Bun.spawnSync(
		[process.execPath, "--preload", "./scripts/testPreload.ts", "-e", REDIS_CLIENT_PROBE],
		{ env: { ...Bun.env, REDIS_URL: redisUrl } },
	)
	return redisClientProbe.stdout.toString().trim()
}
