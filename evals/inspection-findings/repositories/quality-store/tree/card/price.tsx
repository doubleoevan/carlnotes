function format(cents:number){return (cents/100).toFixed(2)}
export function Price({cents}:{cents:number}){return <span>{format(cents)}</span>}
