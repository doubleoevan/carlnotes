export function getData(receipt: {amount:number}) { return receipt.amount }
export function handle(receipt: {paid:boolean}) { return receipt.paid }
export function processBill(receipt: {id:string}) { return receipt.id }
