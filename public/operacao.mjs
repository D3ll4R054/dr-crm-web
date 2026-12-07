import { siteDoLead } from "./lead.mjs";
export function oportunidade(l){
  const { status } = siteDoLead(l);
  if(l.siteDeclarado==='com_site')return 'Google Ads · Cliente confirmou que tem site. Perguntar se já anuncia.';
  if(l.siteDeclarado==='sem_site')return 'Site piloto · Cliente confirmou que está sem site. Oferecer prévia.';
  const relato=[l.inventarioTI?.sistema,l.inventarioTI?.pcs,l.inventarioTI?.rede,l.inventarioTI?.impressoras].filter(Boolean).join(' ');
  if(/travando|lentidão|computador lento|queda de conexão/i.test(relato))return 'Suporte de TI · Problema registrado no inventário. Oferecer avaliação.';
  if(status==='sem_site')return 'Sites · Oferecer prévia.';
  if(status==='com_site')return 'Google Ads · Site informado. Perguntar como os clientes encontram a empresa.';
  return 'Qualificar · Confirmar se a empresa já tem site próprio.';
}
export function indiceDuplicados(leads){
  const grupos=new Map(), resultado=new Map();
  for(const l of leads){
    const fone=String(l.telefone||'').replace(/\D/g,'').replace(/^55(?=\d{10,11}$)/,'');
    let host='';try{host=new URL(l.website).hostname.toLowerCase().replace(/^www\./,'')}catch{}
    const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
    const chaves=[];
    if(/^\d{10,11}$/.test(fone))chaves.push('t'+fone);
    if(host&&!/(^|\.)(instagram\.com|facebook\.com|fb\.com|linktr\.ee|wa\.me|whatsapp\.com|google\.com|bit\.ly|tiktok\.com|linkedin\.com)$/.test(host))chaves.push('w'+host);
    if(l.endereco&&l.nome)chaves.push('e'+norm(l.nome)+'|'+norm(l.endereco));
    for(const k of chaves){if(!grupos.has(k))grupos.set(k,[]);grupos.get(k).push(l.id)}
  }
  for(const ids of grupos.values())if(ids.length>1)for(const id of ids){if(!resultado.has(id))resultado.set(id,new Set());for(const outro of ids)if(outro!==id)resultado.get(id).add(outro)}
  return resultado;
}
export function metricas(leads){
  const grupos=new Map();
  for(const l of leads){
    const oferta=l.ultimaAbordagem?.oferta||l.ofertaInicial||'Oferta não registrada';
    const venda=l.vendaRegistradaOferta||oferta;
    const humanas=l.ofertasRespondidas||[];
    const etapas=[
      [...(l.ofertasAbordadas||[]),...(l.ultimoContatoEm||l.ultimaAbordagem?.enviadoEm?[oferta]:[])],
      humanas,
      (l.ofertasAutorizadas||[]).filter(x=>x==='Site piloto'),
      [...(l.ofertasVendidas||[]),...(l.statusFunil==='fechado'?[venda]:[])]
    ];
    if(!humanas.length && l.ultimaRespostaCliente && (l.ofertasAbordadas||[]).length<=1) etapas[1]=[l.ofertasAbordadas?.[0]||oferta];
    for(const [i,nomes] of etapas.entries())for(const n of new Set(nomes.filter(Boolean))){
      const nicho=l.nichoBusca||l.categoria||'Sem nicho',key=JSON.stringify([nicho,n]);
      if(!grupos.has(key))grupos.set(key,{nicho,oferta:n,totais:[0,0,0,0]});
      grupos.get(key).totais[i]++;
    }
  }
  return [...grupos.values()].sort((a,b)=>a.nicho.localeCompare(b.nicho)||a.oferta.localeCompare(b.oferta));
}
