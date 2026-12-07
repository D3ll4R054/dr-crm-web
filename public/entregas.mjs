export const fases = ["Briefing recebido","Em produção","Prévia enviada","Ajustes solicitados","Aprovado"];
export function faseAtual(l){
  if(fases.includes(l.fasePainel)) return l.fasePainel;
  if(l.pilotoEnviadoEm) return fases[2];
  if(l.pilotoPublicadoUrl) return fases[1];
  return l.briefingPiloto || l.fluxoSite==="concluido" ? fases[0] : "";
}
export function tarefasEntrega(l){
  const vendas=new Set(l.ofertasVendidas||[]);
  if(l.statusFunil==="fechado") vendas.add(l.vendaRegistradaOferta||l.oportunidade?.oferta||l.ofertaInicial||l.ofertaSugerida||"Serviço contratado");
  for(const op of [l.oportunidade,...Object.values(l.outrasOportunidades||{})])if(op?.etapa==="fechado") vendas.add(op.oferta);
  const tarefas=new Map();
  for(const nome of vendas){
    if(!nome)continue;
    let conhecido=false;
    for(const [teste,servico,itens] of [
      [/site|landing|página/i,"Site",["Confirmar domínio","Receber conteúdo","Publicar site"]],
      [/ads|tráfego|trafego/i,"Google Ads",["Conferir acessos","Definir objetivo","Configurar medição"]],
      [/\bti\b|suporte|assistência/i,"Suporte de TI",["Agendar visita","Registrar inventário","Entregar avaliação inicial"]]
    ])if(teste.test(nome)){conhecido=true;for(const item of itens)tarefas.set(servico+" · "+item,true)}
    if(!conhecido)tarefas.set(nome+" · Definir primeira entrega",true);
  }
  return [...tarefas.keys()];
}
