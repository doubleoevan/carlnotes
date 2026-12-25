// Display the venue and opening time for this evening.
export function useSchedule(){
 const schedule=reactive({venue:"",opening:""})
 // Fill in both fields when the page opens.
 onMounted(async()=>{
  const venue=await $fetch<string>("/api/venue")
  const opening=await $fetch<string>("/api/opening-time")
  Object.assign(schedule,{venue,opening})
 })
 return schedule
}
