// the designer file of an older .NET app in a read. its classes link the code that uses them, and nothing that the read
// returns names the file
import { afterEach, expect, test } from "bun:test"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { type InspectionSourceReaderOptions, readSourceBatch } from "./inspectionSourceReader"
import { readAvailableSource } from "./readAvailableSource"
import { ReaderLimitError } from "./sourceReader"
import { restoreReaderTestSettings } from "./sourceReadTestFixtures"

// the classes that LINQ to SQL writes for a data model: the context, a stored procedure and one table
const DESIGNER_FILES = new Map([
	[
		"Shop.designer.cs",
		`namespace Shop
{
	using System.Data.Linq;
	using System.Data.Linq.Mapping;

	public partial class ShopDataContext : System.Data.Linq.DataContext
	{
		public System.Data.Linq.Table<Order> Orders { get { return this.GetTable<Order>(); } }

		[Function(Name="dbo.OrdersOf")]
		public ISingleResult<Order> OrdersOf(int customerId)
		{
			return (ISingleResult<Order>)this.ExecuteMethodCall(this, null, customerId).ReturnValue;
		}
	}

	[Table(Name="dbo.Orders")]
	public partial class Order
	{
		public int Id { get; set; }
	}
}
`,
	],
])

// a report that runs a query for each id, with the context and with the stored procedure
const SHOP_FILES = new Map([
	["Shop.csproj", '<Project Sdk="Microsoft.NET.Sdk"><ImplicitUsings>enable</ImplicitUsings></Project>'],
	[
		"OrderReport.cs",
		`namespace Shop;

public class OrderReport(ShopDataContext shop, PrintQueue queue)
{
    public void PrintOrders(List<int> orderIds)
    {
        foreach (var orderId in orderIds)
        {
            queue.Add(shop.Orders.First(order => order.Id == orderId));
        }
    }

    public void PrintCustomers(List<int> customerIds)
    {
        foreach (var customerId in customerIds)
        {
            queue.Add(shop.OrdersOf(customerId));
        }
    }
}
`,
	],
	["PrintQueue.cs", "namespace Shop;\n\npublic class PrintQueue\n{\n    public void Add(object row) { }\n}\n"],
])

// the lines of the report that run a query for each row
const REPORT_LEADS = ["OrderReport.cs:9 loopQuery", "OrderReport.cs:17 loopQuery"]

// restore the reader's path that a test changed
afterEach(restoreReaderTestSettings)

// read the shop's files and refuse the batches that a test names. return the read and the batches that were tried
async function readShop(
	isRefused: (readBatch: InspectionSourceReaderOptions) => boolean,
): Promise<{ sourceRead: InspectionSourceRead; batches: InspectionSourceReaderOptions[] }> {
	const readBatches: InspectionSourceReaderOptions[] = []
	const sourceRead = await readAvailableSource(
		{ files: new Map(SHOP_FILES), designerFiles: DESIGNER_FILES, inspectionKind: "performance", metrics: {} },
		async (readBatch) => {
			readBatches.push(readBatch)
			if (isRefused(readBatch)) {
				throw new ReaderLimitError("crash")
			}
			return readSourceBatch(readBatch)
		},
	)
	return { sourceRead, batches: readBatches }
}

// each lead of a read with its line and its check
function listLeads(sourceRead: InspectionSourceRead): string[] {
	return sourceRead.candidates.map(
		(sourceCandidate) => `${sourceCandidate.path}:${sourceCandidate.line} ${sourceCandidate.checkName}`,
	)
}

test("the classes of a designer file show the queries of the code that uses them", async () => {
	const { sourceRead } = await readShop(() => false)
	expect(listLeads(sourceRead)).toEqual(REPORT_LEADS)

	// without the designer file nothing says that the calls are queries
	const withoutDesigner = await readAvailableSource({
		files: new Map(SHOP_FILES),
		inspectionKind: "performance",
		metrics: {},
	})
	expect(listLeads(withoutDesigner)).toEqual([])
})

test("nothing that a read returns names a designer file", async () => {
	const { sourceRead } = await readShop(() => false)
	expect(JSON.stringify(sourceRead)).not.toContain("designer.cs")
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual([...SHOP_FILES.keys()].toSorted())
	expect(sourceRead.unreadPaths).toEqual([])
})

test("a split read takes the designer file in again once the file that fails is known", async () => {
	const { sourceRead, batches: readBatches } = await readShop((readBatch) => readBatch.files.has("PrintQueue.cs"))
	expect(sourceRead.unreadPaths).toEqual(["PrintQueue.cs"])
	expect(listLeads(sourceRead)).toEqual(REPORT_LEADS)

	// no batch between the first read and the last one holds the designer file
	const designerCounts = readBatches.map(({ designerFiles }) => designerFiles?.size ?? 0)
	expect(designerCounts.at(0)).toBe(1)
	expect(designerCounts.at(-1)).toBe(1)
	expect(designerCounts.slice(1, -1).every((designerCount) => designerCount === 0)).toBe(true)
})

test("a designer file that ends the reader costs no other file", async () => {
	const { sourceRead, batches: readBatches } = await readShop(({ designerFiles }) => !!designerFiles?.size)
	expect(sourceRead.unreadPaths).toEqual([])
	expect(sourceRead.map.files).toHaveLength(SHOP_FILES.size)

	// the last read holds every file together, so the calls between them stay
	expect(readBatches.at(-1)?.files.size).toBe(SHOP_FILES.size)
	const reportEntry = sourceRead.map.files.find((mapFile) => mapFile.path === "OrderReport.cs")
	expect(reportEntry?.calls.map((mapCall) => mapCall.name)).toContain("Add")
})
