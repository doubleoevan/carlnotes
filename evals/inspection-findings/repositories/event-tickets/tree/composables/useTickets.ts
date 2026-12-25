// List admissions in the current batch.
export function useTickets(){
 const tickets=ref<{id:string, name:string}[]>([])
 onMounted(async()=>{
  tickets.value=await $fetch("/api/tickets?limit=80")
 })
 return tickets
}
