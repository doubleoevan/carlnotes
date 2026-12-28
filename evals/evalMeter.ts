import { measureEval } from "./evalSpend"

// load only for a budgeted invocation of a registered suite
if (!Bun.env.EVAL_SUITE) {
	throw Error("Missing eval suite")
}
await measureEval(Bun.env.EVAL_SUITE)
