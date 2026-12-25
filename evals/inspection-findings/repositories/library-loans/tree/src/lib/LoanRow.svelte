<script lang="ts">
 import {onMount} from "svelte"
 export let book:{id:string,title:string}
 let due=""
 onMount(async()=>{
  const response=await fetch("/api/due/"+book.id)
  due=await response.text()
 })
</script>
<article>{book.title} · {due}</article>
