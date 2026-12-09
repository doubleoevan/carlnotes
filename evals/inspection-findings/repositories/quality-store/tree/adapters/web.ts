export function readWebOrder(id:string){ if(!id) throw new Error('invalid order'); return {ok:true,id} }
