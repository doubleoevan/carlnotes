// Fetch a single page with the return date already attached.
export async function load({fetch}:import("./$types").PageLoadEvent){
 const [profile,books]=await Promise.all([fetch("/api/profile"),fetch("/api/returns?limit=30")])
 return {name:await profile.text(),books:await books.json()}
}
