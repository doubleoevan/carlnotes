<script lang="ts">
 import {onMount} from "svelte"
 import ReturnRow from "$lib/ReturnRow.svelte"
 export let data:import("./$types").PageData
 let address=""
 onMount(async()=>{
  const profile=await fetch("/api/home-library")
  const library=await fetch("/api/location/"+await profile.text())
  address=await library.text()
 })
</script>
<header>
 <nav aria-label="My library">
  <a href="/">Current loans</a>
  <a href="/history">Membership</a>
  <a href="/returns" aria-current="page">Recently returned</a>
 </nav>
 <h1>{data.name} · {address}</h1>
</header>
<aside aria-label="Account summary">
 <h2>Your recent returns</h2>
 {#if data.books.length}
  <p>You returned {data.books.length} items this month. Your most recent returns appear first.</p>
 {:else}
  <p>There are no returned items to show yet. View the loans page to check your next due date.</p>
 {/if}
 <details>
  <summary>Missing an item?</summary>
  <p>Items returned after closing appear when the branch checks the return box. Ask at the desk with your receipt to confirm a return.</p>
 </details>
 <details>
  <summary>Using a different branch</summary>
  <p>At a partner library, keep your drop-off receipt until your book appears here. The return date is the date on the receipt.</p>
 </details>
</aside>
{#each data.books as book (book.id)}
 <ReturnRow {book}/>
{/each}
