// one request sent to a Bun child process of its own, which says it is ready, replies once, and is stopped. the child
// process's script calls endWithParentOnly and sends { status: "ready" } over ipc, then reads the request and sends its
// reply. a large request can be sent in parts, each part in a message of its own after the request

// the reply that a child process sends before its request
type ReadyReply = { status: "ready" }

// a child process's script, what it is sent, and the limits and errors of its run
type RunChildProcessRequestOptions<Request, Reply, Result> = {
	// the script, its request, the parts that follow the request if any, the bytes its standard input reads if any, its
	// environment, and how long it may run
	scriptPath: string
	request: Request
	requestParts?: Iterable<unknown>
	preferSmallHeap?: boolean
	stdin?: ReadableStream<Uint8Array>
	env: Record<string, string>
	timeLimitMs: number

	// what a reply settles with, the errors of the time limit and the exit, and a step after the spawn
	toResult: (reply: Reply) => Result
	toTimeLimitError: () => Error
	toExitError: (exitedProcess: { exitCode: number; signalCode: Bun.Subprocess["signalCode"] }) => Error
	silent?: boolean
	// isolate subprocesses whose helpers must stop with them
	separateProcessGroup?: boolean
	beforeStop?: (childProcess: Bun.Subprocess) => void
	onProgress?: (childMessage: unknown) => boolean
	afterSpawn?: (childProcess: Bun.Subprocess) => void
	// takes the child process's standard output from its start. the output ends once the child process is stopped
	readOutput?: (output: ReadableStream<Uint8Array>) => void
}

/**
 * Starts the script in a child process with the runtime this process runs on, sends the request once the child process
 * is ready, and returns what toResult makes of its reply. The child process is stopped however the run ends. Rejects
 * with the error toResult throws, the error of a request that cannot be sent, toTimeLimitError's error if the time
 * limit passes, and toExitError's error if the child process exits with no reply.
 */
export function runChildProcessRequest<Request, Reply, Result>(
	runOptions: RunChildProcessRequestOptions<Request, Reply, Result>,
): Promise<Result> {
	// the request, and what the reply, the time limit, and the exit settle with
	const { request, toResult, toTimeLimitError, toExitError } = runOptions
	return new Promise((resolve, reject) => {
		// settle with whichever comes first: the reply, the time limit, or the exit
		let isSettled = false
		const settle = (settlePromise: () => void): void => {
			if (isSettled) {
				return
			}

			// stop the timer and the child process
			isSettled = true
			clearTimeout(timeLimitTimer)
			runOptions.beforeStop?.(childProcess)
			childProcess.kill("SIGKILL")
			settlePromise()
		}

		// send the request and then its parts once the child process is ready for them. a request that cannot be sent
		// rejects
		const sendRequest = (): void => {
			try {
				childProcess.send(request)

				// each part in a message of its own
				for (const requestPart of runOptions.requestParts ?? []) {
					childProcess.send(requestPart)
				}
			} catch (error) {
				settle(() => reject(error instanceof Error ? error : new Error(String(error))))
			}
		}

		// settle with what toResult makes of the reply, or with the error it throws
		const settleWithReply = (reply: Reply): void =>
			settle(() => {
				try {
					resolve(toResult(reply))
				} catch (error) {
					reject(error)
				}
			})

		// the child process says it is ready, then replies, or exits without a reply
		const childProcess = Bun.spawn(
			[process.execPath, ...(runOptions.preferSmallHeap ? ["--smol"] : []), runOptions.scriptPath],
			{
				env: runOptions.env,
				detached: runOptions.separateProcessGroup ?? false,
				stdio: [
					runOptions.stdin ?? "ignore",
					runOptions.readOutput ? "pipe" : runOptions.silent ? "ignore" : "inherit",
					runOptions.silent ? "ignore" : "inherit",
				],
				serialization: "advanced",
				ipc: (childMessage: ReadyReply | Reply): void => {
					// ignore late replies and let the caller consume progress updates
					if (isSettled || runOptions.onProgress?.(childMessage)) {
						return
					}

					// send the request on readiness and settle on the final reply
					if (isReadyReply(childMessage)) {
						sendRequest()
					} else {
						settleWithReply(childMessage)
					}
				},
			},
		)

		// a child process still running at its time limit is stopped
		const timeLimitTimer = setTimeout(() => settle(() => reject(toTimeLimitError())), runOptions.timeLimitMs)
		runOptions.afterSpawn?.(childProcess)
		if (childProcess.stdout) {
			runOptions.readOutput?.(childProcess.stdout)
		}

		// the exit is read from the child process's promise, which settles after the timer and the child process are
		// set. an exit callback may run before the spawn returns
		void childProcess.exited.then((exitCode) =>
			settle(() => reject(toExitError({ exitCode, signalCode: childProcess.signalCode }))),
		)
	})
}

/**
 * Makes this child process end with its parent and at no SIGTERM. A container's runtime can send its stop signal to
 * every process, and the parent, which finishes its work first, still waits for this process's reply.
 */
export function endWithParentOnly(): void {
	process.on("disconnect", () => process.exit(0))
	process.on("SIGTERM", () => {})
}

// whether a child process's message says it is ready for its request
function isReadyReply(childMessage: unknown): childMessage is ReadyReply {
	return (childMessage as ReadyReply | null)?.status === "ready"
}

/**
 * Returns a child process's environment: the folder its temporary files go to, and each named setting that this
 * process has. A child process gets no other part of this process's environment, which holds every secret.
 */
export function toChildProcessEnvironment(
	temporaryFolder: string,
	settingNames: readonly string[],
): Record<string, string> {
	const childProcessEnvironment: Record<string, string> = { TMPDIR: temporaryFolder }

	// pass each setting on that this process has
	for (const settingName of settingNames) {
		const setting = Bun.env[settingName]
		if (setting) {
			childProcessEnvironment[settingName] = setting
		}
	}
	return childProcessEnvironment
}
