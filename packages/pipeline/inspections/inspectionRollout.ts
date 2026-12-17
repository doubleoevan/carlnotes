/**
 * Returns whether a workflow or shell step can replace a running deployment.
 */
export function isRolloutInstruction(deploymentLine: string): boolean {
	// Unwrap workflow steps while keeping quoted shell arguments intact.
	if (!/\b(?:kubectl|helm|flyctl|aws|docker)\b/i.test(deploymentLine)) {
		return false
	}
	const deploymentInstruction = deploymentLine.trim().replace(/^-\s+/, "")
	const deploymentStep = /^(?:run|command|script)\s*:\s*(.*)$/i.exec(deploymentInstruction)?.[1]
	const shellCommand = deploymentStep?.replace(/^(["'])(.*)\1$/, "$2") ?? deploymentInstruction
	const commandTokens = shellCommand.match(/(?:[^\s"';&|]|"(?:\\.|[^"\\])*"|'[^']*')+|[;&|]+|["']/g) ?? []
	// Split only at unquoted command boundaries and ignore trailing shell comments.
	let deploymentCommand: string[] = []
	for (const commandToken of commandTokens) {
		if (commandToken.startsWith("#")) {
			break
		}
		// Keep quoted arguments together until the next command separator.
		if (!/^[;&|]/.test(commandToken)) {
			// remove shell quoting only after finding the boundary of this argument
			deploymentCommand.push(commandToken.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, "$1$2"))
			continue
		}
		// Check each complete command before starting the next one.
		if (isRolloutCommand(deploymentCommand)) {
			return true
		}
		deploymentCommand = []
	}
	return isRolloutCommand(deploymentCommand)
}

function rolloutExecutableIndex(deploymentCommand: string[]): number {
	let tokenIndex = 0
	while (tokenIndex < deploymentCommand.length) {
		const token = deploymentCommand[tokenIndex] ?? ""
		if (/^(?:(?:env|then|do|if|elif|else|exec|command)$|[a-zA-Z_]\w*=)/.test(token)) {
			tokenIndex++
			continue
		}
		// Preserve the executable position when sudo takes an argument or switch.
		if (token !== "sudo") {
			return tokenIndex
		}
		tokenIndex++
		while (deploymentCommand[tokenIndex]?.startsWith("-")) {
			const sudoOption = deploymentCommand[tokenIndex] ?? ""
			tokenIndex += /^(?:-[ughpCDRT]|--(?:user|group|host|prompt|close-from|chdir|chroot|command-timeout))$/.test(
				sudoOption,
			)
				? 2
				: 1
		}
	}
	return -1
}

function isRolloutCommand(deploymentCommand: string[]): boolean {
	// A local or server dry run cannot replace the running worker.
	if (deploymentCommand.some((commandToken) => /^--dry-run(?:$|=(?!false$|none$))/.test(commandToken))) {
		return false
	}
	// Skip shell prefixes while leaving echoed and quoted examples alone.
	const executableIndex = rolloutExecutableIndex(deploymentCommand)
	if (executableIndex < 0) {
		return false
	}
	// Inspect only the verb in the executable position.
	const executable = deploymentCommand[executableIndex]
	const commandArguments = rolloutArguments(deploymentCommand.slice(executableIndex + 1))
	const [commandVerb, deploymentAction] = commandArguments
	switch (executable) {
		case "kubectl":
			return isKubectlRelease(commandArguments)
		// Recognize service updates and forced Compose replacements.
		case "docker":
			return (
				(commandVerb === "service" && deploymentAction === "update") ||
				(commandVerb === "compose" && isComposeRollout(commandArguments.slice(1)))
			)
		// Require explicit deployment commands from each supported tool.
		case "docker-compose":
			return isComposeRollout(commandArguments)
		case "helm":
			return commandVerb === "upgrade"
		case "flyctl":
			return commandVerb === "deploy"
		// Require the ECS service update verb.
		case "aws":
			return commandVerb === "ecs" && deploymentAction === "update-service"
		default:
			return false
	}
}

// Locate the first verb after global options, including those with a separate value.
function rolloutArguments(commandArguments: string[]): string[] {
	let tokenIndex = 0
	for (
		let optionFlag = commandArguments[tokenIndex];
		optionFlag?.startsWith("-");
		optionFlag = commandArguments[tokenIndex]
	) {
		// Leave the next argument in place for a switch or a value attached to its flag.
		const standaloneSwitch =
			/^(?:--(?:compatibility|all-resources|warnings-as-errors|insecure-skip-tls-verify|disable-compression|match-server-version|debug|no-verify-ssl|no-sign-request|no-cli-pager|verbose|quiet)?|-[nfp].+)$/
		tokenIndex += optionFlag.includes("=") || standaloneSwitch.test(optionFlag) ? 1 : 2
	}
	return commandArguments.slice(tokenIndex)
}

function isComposeRollout(commandArguments: string[]): boolean {
	const [composeVerb, ...composeOptions] = rolloutArguments(commandArguments)
	return composeVerb === "up" && composeOptions.includes("--force-recreate")
}

function isKubectlRelease(commandArguments: string[]): boolean {
	const [commandVerb, deploymentAction] = commandArguments
	// Accept only operations that can replace running workloads.
	return (
		commandVerb === "apply" ||
		commandVerb === "replace" ||
		(commandVerb === "rollout" && (deploymentAction === "restart" || deploymentAction === "undo")) ||
		(commandVerb === "set" && deploymentAction === "image")
	)
}
