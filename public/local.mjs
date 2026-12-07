export async function api(rota,payload={}){
 const r=await fetch('/api/'+rota,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 const j=await r.json();if(!r.ok)throw Error(j.error||'Falha no servidor');return j
}
export const auth={currentUser:null};
export const onAuthStateChanged=(a,fn)=>queueMicrotask(()=>fn(a.currentUser));
export async function signOut(){await api('logout');location.reload()}
export const getFirestore=()=>null,getFunctions=()=>null;
export const httpsCallable=(_,name)=>async data=>({data:await api('rpc/'+name,data)});
export const collection=(_, ...parts)=>parts;
export const doc=(base,...parts)=>{const p=[...(base||[]),...parts];return {tenant:p[1],id:p[3]||Array.from(crypto.getRandomValues(new Uint8Array(10)),x=>x.toString(16).padStart(2,'0')).join('')}};
export const serverTimestamp=()=>({opCRM:'now'}),arrayUnion=(...values)=>({opCRM:'union',values});
export class Timestamp{constructor(seconds,nanoseconds){Object.assign(this,{seconds,nanoseconds})}toMillis(){return this.seconds*1000+this.nanoseconds/1e6}}
export const updateDoc=(ref,data)=>api('lead',{...ref,op:'update',data}),deleteDoc=ref=>api('lead',{...ref,op:'delete'});
export async function runTransaction(_,fn){
 let rev,change;const result=await fn({get:async ref=>{const s=await api('lead',{...ref,op:'get'});rev=s.rev;return {exists:()=>true,data:()=>s.data}},update:(ref,data)=>{change={...ref,data}}});
 if(change)await api('lead',{...change,rev,op:'update'});return result
}
export function onSnapshot(_,opts,fn,error){
 let stopped=false,timer;
 async function poll(){try{const {leads}=await api('rpc/listarLeadsTenant');if(!stopped)fn({metadata:{fromCache:false},docs:leads.map(l=>({id:l.id,data:()=>JSON.parse(JSON.stringify(l),(k,v)=>v&&Number.isInteger(v._seconds)?new Timestamp(v._seconds,v._nanoseconds):v)}))})}catch(e){if(!stopped)error(e)}finally{if(!stopped)timer=setTimeout(poll,4000)}}
 poll();return ()=>{stopped=true;clearTimeout(timer)}
}
