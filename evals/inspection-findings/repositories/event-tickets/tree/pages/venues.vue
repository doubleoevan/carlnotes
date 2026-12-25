<script setup lang="ts">
const schedule=useSchedule()
</script>
<template>
  <main><h1>{{ schedule.venue }}</h1><p>{{ schedule.opening }}</p></main>
</template>
