// Quantity
export function quantity(items:string[]){return items.length}
// Total
export function total(prices:number[]){return prices.reduce((a,b)=>a+b,0)}
