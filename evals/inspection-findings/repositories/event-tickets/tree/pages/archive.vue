<script setup lang="ts">
const archived=ref<{id:string,name:string,status:string}[]>([])
const venue=ref("")
onMounted(async()=>{
 const [name,history]=await Promise.all([
   $fetch<string>("/api/venue"),
   $fetch<typeof archived.value>("/api/archive?limit=40")
 ])
 venue.value=name
 archived.value=history
})
const preferences=reactive({compact:false})
watch(preferences,()=>{
 localStorage.setItem("archive-view",JSON.stringify(preferences))
},{deep: true})
</script>
<template>
 <main>
  <header>
   <h1>{{venue}} admissions</h1>
   <nav aria-label="Box office">
    <a href="/">Live check-ins</a>
    <a href="/venues">Venue schedule</a>
    <a aria-current="page" href="/archive">Previous admissions</a>
   </nav>
  </header>
  <aside>
   <h2>Recent admissions</h2>
   <p v-if="!archived.length">No tickets were checked in at this gate.</p>
   <p v-else>{{archived.length}} tickets checked in, newest first. Select compact mode to compare names at the door.</p>
   <details>
    <summary>About the archive</summary>
    <p>The archive shows the last forty admissions at this venue. Walk-ins are counted separately.</p>
   </details>
  </aside>
  <label><input type="checkbox" v-model="preferences.compact"/>Compact</label>
  <HistoryRow v-for="ticket in archived" :key="ticket.id" :ticket="ticket" />
 </main>
</template>
