import { checkAgentParity } from "./agentParity"

// show every broken connection in one preflight run
const violations = await checkAgentParity(process.cwd())
if (violations.length) {
	console.error(`agent parity: ${violations.length} violation(s)\n${violations.join("\n")}`)
	process.exit(1)
}

console.log("agent parity: all registered agents share the project rules, skills, workflows and edit checks")
