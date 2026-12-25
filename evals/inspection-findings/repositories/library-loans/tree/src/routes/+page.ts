// Load independent catalog and account summaries before opening the dashboard.
export async function load({fetch}:import("./$types").PageLoadEvent){
 const summary=await fetch("/api/account")
 const catalog=await fetch("/api/loans?limit=60")
 return {account:await summary.json(),books:await catalog.json()}
}
