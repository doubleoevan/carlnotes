<script setup lang="ts">
const props=defineProps<{ticket:{id:string,name:string}}>()
const status=ref("")
onMounted(async()=>{
  status.value=await $fetch("/api/check-ins/"+props.ticket.id)
})
</script>
<template><article>{{ ticket.name }} · {{ status }}</article></template>
