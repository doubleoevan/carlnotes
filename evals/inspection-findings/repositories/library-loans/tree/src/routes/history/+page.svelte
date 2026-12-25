<script lang="ts">
 import {onMount} from "svelte"
 let branch=""
 let membership=""
 onMount(async()=>{
   const profile=await fetch("/api/profile")
   const library=await fetch("/api/branch")
   membership=await profile.text()
   branch=await library.text()
 })
</script>
<header>
 <a href="/">Current loans</a>
 <h1>Membership at {branch}</h1>
</header>
<main>
 <dl>
  <dt>Home branch</dt><dd>{branch}</dd>
  <dt>Current plan</dt><dd>{membership}</dd>
 </dl>
 <section>
  <h2>Manage your borrowing</h2>
  <p>Your plan determines which collections you can borrow from and how long you can keep each item.</p>
  <a href="/returns">See recent returns</a>
  <details>
   <summary>Renewing your card</summary>
   <p>Bring your library card and proof of address to {branch}. If your card is lost, ask the team to block the old card first.</p>
  </details>
 </section>
</main>
