// exclude private inputs and outputs from the app's AI SDK telemetry
export const PRIVATE_MODEL_OPTIONS = {
	telemetry: { isEnabled: false, recordInputs: false, recordOutputs: false },
} as const

// the stream consumer reports a sanitized error in place of the SDK's default console output
export const PRIVATE_MODEL_STREAM_OPTIONS = { ...PRIVATE_MODEL_OPTIONS, onError: () => {} } as const
