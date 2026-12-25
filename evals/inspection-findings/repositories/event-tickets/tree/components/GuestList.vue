<script setup lang="ts">
const guests=ref<{id:string, name:string}[]>([])
function admit(name:string){
 guests.value.push({id:crypto.randomUUID(),name})
}
watch(guests,()=>{
 localStorage.setItem("guest-log",JSON.stringify(guests.value))
},{deep: true})
</script>
<template>
  <section>
    <h2>Walk-ins today</h2>
    <input placeholder="Guest name" @keyup.enter="admit(($event.target as HTMLInputElement).value)" />
    <output>{{ guests.length }}</output>
  </section>
</template>
