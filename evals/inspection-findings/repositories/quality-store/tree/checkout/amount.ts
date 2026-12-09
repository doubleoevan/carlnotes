export function checkoutAmount(cents: number) {
 return Math.round(cents * 1075 / 1000 + Number.EPSILON)
}
