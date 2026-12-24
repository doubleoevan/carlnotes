// fails a test run in which a test file leaves another BETTER_AUTH_SECRET behind. bunfig.toml loads this file after
// testPreload.ts. a shared fixture keeps the placeholders that it signed for every later file, whose tests would sign
// the same names differently
import { afterAll } from "bun:test"

const authSecret = Bun.env.BETTER_AUTH_SECRET
afterAll(() => {
	if (Bun.env.BETTER_AUTH_SECRET !== authSecret) {
		throw new Error("a test file changed BETTER_AUTH_SECRET. restore it there with saveEnvSettings")
	}
})
