<script setup lang="ts">
const tickets = useTickets()
</script>
<template>
  <main>
    <h1>Recent admissions</h1>
    <TicketRow v-for="ticket in tickets" :key="ticket.id" :ticket="ticket" />
    <GuestList />
  </main>
</template>
