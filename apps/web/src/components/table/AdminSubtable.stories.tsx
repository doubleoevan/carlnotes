import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, within } from "storybook/test"
import { AdminSubtable } from "./AdminSubtable"
import { TablePagination, usePaginatedRowSort } from "./TablePagination"

function TeamList({ rows }: { rows: string[] }) {
	const { pageRows, pagination } = usePaginatedRowSort({
		rows,
		valueByKey: { team: (team: string) => team },
		initialSort: { key: "team" },
	})
	return (
		<>
			<ul>
				{pageRows.map((row) => (
					<li key={row}>{row}</li>
				))}
			</ul>
			<TablePagination {...pagination} />
		</>
	)
}

const meta = {
	title: "Table/AdminSubtable",
	component: AdminSubtable<string>,
	args: {
		queryKey: ["admin-team-example"],
		rows: ["Amber", "Blue", "Coral", "Green", "Indigo"],
		initialSortKey: "team",
		totalCount: 7,
		nextCursor: "next",
		fetchPage: async () => ({ rows: ["Orange", "Yellow"], nextCursor: null }),
		renderTable: (rows) => <TeamList rows={rows} />,
	},
} satisfies Meta<typeof AdminSubtable<string>>
export default meta

export const FirstPage: StoryObj<typeof meta> = {
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByText("Amber")).toBeVisible()
		await expect(canvas.queryByText("Yellow")).toBeNull()
	},
}
