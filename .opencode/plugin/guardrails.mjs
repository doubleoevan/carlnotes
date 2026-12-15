// run the shared Git checks after each editing tool
export const GuardrailsPlugin = async ({ $, directory }) => {
  const editTools = new Set(["edit", "write", "apply_patch"])

  return {
    "tool.execute.after": async ({ tool: editedToolName }) => {
      if (!editTools.has(editedToolName)) return

      // send all diagnostics back to the agent together
      try {
        await $`root=$(git rev-parse --show-toplevel) && bash "$root/scripts/check-edits.sh"`.cwd(directory).quiet()
      } catch (editCheckError) {
        throw new Error(editCheckError?.stderr?.toString() || String(editCheckError))
      }
    },
  }
}
