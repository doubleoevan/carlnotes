// what every bun test run starts with. bunfig.toml loads this file before the first test file
import { restoreRedisClient } from "@carlnotes/db/redisClientStub"

// give a run without Doppler a test key ring, so private text and the encrypted column types work in every test.
// a test that needs no ring or another one sets ENCRYPTION_KEYS and restores it
Bun.env.ENCRYPTION_KEYS ??= `test:${Buffer.alloc(32, 3).toString("base64")}`

// keep a run without REDIS_URL off this machine's Redis. a run that sets REDIS_URL keeps its Redis
restoreRedisClient()
