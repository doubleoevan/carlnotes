// the mobile toast host: buttons that raise a plain, an error, and a success toast with Undo through the Toaster the
// root layout mounts, because a second host would show each toast twice, with the web stories' names
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { toast } from "sonner-native"
import { Button } from "./button"
import { Toaster } from "./sonner"
import { Text } from "./text"

const meta = {
	title: "Primitives/Toaster",
	component: Toaster,
	parameters: { layout: "fullscreen" },
	// one button per kind of toast the app raises
	render: () => (
		<View className="flex-1 justify-center gap-3 p-4">
			<Button
				variant="outline"
				accessibilityLabel="Show a toast"
				onPress={() => toast("Five attachments max per message.")}
			>
				<Text>Show a toast</Text>
			</Button>
			<Button
				variant="outline"
				accessibilityLabel="Show an error"
				onPress={() => toast.error("Carl couldn't move that brew. Try again.")}
			>
				<Text>Show an error</Text>
			</Button>
			<Button
				variant="outline"
				accessibilityLabel="Show a success with Undo"
				onPress={() =>
					toast.success("Moved to Friday at 9:00 AM.", { action: { label: "Undo", onClick: () => toast("Undone.") } })
				}
			>
				<Text>Show a success with Undo</Text>
			</Button>
		</View>
	),
} satisfies Meta<typeof Toaster>

export default meta
type Story = StoryObj<typeof meta>

// each kind of toast, in the global Latte and Dark roast controls
export const Default: Story = {}

// each kind of toast in dark mode
export const Dark: Story = { globals: { backgrounds: { value: "dark" } } }
