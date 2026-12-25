<script setup lang="ts">
defineProps<{ticket:{name:string,status:string}}>()
</script>
<template><article>{{ ticket.name }} · {{ ticket.status }}</article></template>
