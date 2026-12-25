<script lang="ts">
 import LoanRow from "$lib/LoanRow.svelte"
 export let data:import("./$types").PageData
</script>
<main>
 <h1>{data.account.name}</h1>
 {#each data.books as book (book.id)}
  <LoanRow {book}/>
 {/each}
</main>
