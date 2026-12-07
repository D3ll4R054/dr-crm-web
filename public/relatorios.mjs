import { contratoDoLead } from "./contrato.mjs";
import { modeloLead } from "./lead.mjs";

const limpar = valor => typeof valor === "string" ? valor.trim().replace(/\s+/g, " ") : "";
const chave = valor => limpar(valor).normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const emCentavos = valor => {
  const n = Math.round(Number(valor) * 100);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};

function grupo(grupos, nome, iniciar) {
  const id = chave(nome);
  if (!grupos.has(id)) grupos.set(id, { nome, ...iniciar() });
  return grupos.get(id);
}

function servicoCanonico(valor) {
  const nome = limpar(valor);
  const id = chave(nome);
  if (["site", "sites", "site piloto", "site piloto gratuito"].includes(id)) return "Sites";
  if (["google ads", "google ads (trafego pago)"].includes(id)) return "Google Ads";
  return nome;
}

function ofertas(lista, ...adicionais) {
  const itens = [...(Array.isArray(lista) ? lista : []), ...adicionais];
  const nomes = itens.map(servicoCanonico).filter(Boolean);
  return new Map(nomes.map(nome => [chave(nome), nome]));
}

function financeiro() {
  return { fechados: 0, receitaCentavos: 0, mrrCentavos: 0, pontualCentavos: 0 };
}

function somarContrato(destino, contrato) {
  const valor = emCentavos(contrato.valor);
  destino.fechados++;
  destino.receitaCentavos += valor;
  if (contrato.cobranca === "recorrente") destino.mrrCentavos += valor;
  else destino.pontualCentavos += valor;
}

export function consolidarRelatorios(leads) {
  const nichos = new Map(), aberturas = new Map(), servicos = new Map();
  const total = { leads: 0, ...financeiro() };
  for (const lead of leads) {
    const ficha = modeloLead(lead);
    const nomeNicho = ficha.nicho || limpar(lead.nichoBusca) || "Sem nicho";
    const nicho = grupo(nichos, nomeNicho, () => ({
      leads: 0, abordados: 0, emAndamento: 0, fechadosEntreAbordados: 0, ...financeiro(),
    }));
    const abertura = limpar(lead.aberturaMedida);
    const abordagemEnviada = Boolean(lead.ultimaAbordagem?.enviadoEm);
    const enviadas = ofertas(lead.ofertasAbordadas,
      lead.ultimaAbordagem?.enviadoEm ? lead.ultimaAbordagem.oferta : "",
      abordagemEnviada && !lead.ofertasAbordadas?.length ? lead.ofertaInicial : "");
    const abordado = Boolean(abertura || abordagemEnviada || enviadas.size ||
      (Array.isArray(lead.chatMensagens) && lead.chatMensagens.some(msg => msg?.autor === "dr_sistemas")));
    const fechado = ficha.etapa === "fechado";
    total.leads++;
    nicho.leads++;
    if (abordado) nicho.abordados++;
    if (ficha.etapa === "negociacao" || ficha.etapa === "proposta") nicho.emAndamento++;
    if (fechado && abordado) nicho.fechadosEntreAbordados++;

    if (abertura) {
      const id = JSON.stringify([chave(nomeNicho), chave(abertura)]);
      if (!aberturas.has(id)) aberturas.set(id, {
        nicho: nomeNicho, nome: abertura, abordados: 0, humanas: 0, automaticas: 0, pilotos: 0, fechados: 0,
      });
      const grupoAbertura = aberturas.get(id);
      grupoAbertura.abordados++;
      if (lead.aberturaHumana === true) grupoAbertura.humanas++;
      if (lead.aberturaAutomatica === true) grupoAbertura.automaticas++;
      if (lead.aberturaPiloto === true) grupoAbertura.pilotos++;
      if (fechado) grupoAbertura.fechados++;
    }

    const respostas = ofertas(lead.ofertasRespondidas);
    const autorizacoes = ofertas(lead.ofertasAutorizadas, lead.autorizacaoEm ? lead.autorizacaoOferta : "");
    const entregas = ofertas(lead.ofertasEntregues, lead.pilotoEnviadoEm ? "Sites" : "",
      lead.materialEnviadoEm ? lead.materialOferta : "");
    const propostas = ofertas(lead.ofertasPropostas, lead.propostaRegistradaOferta);
    const eventos = [enviadas, respostas, autorizacoes, entregas, propostas];
    const relatorioServico = nome => grupo(servicos, nome, () => ({
      abordados: 0, respostas: 0, autorizacoes: 0, entregas: 0, propostas: 0,
      fechadosEntreAbordados: 0, ...financeiro(),
    }));
    for (const [i, lista] of eventos.entries()) {
      const campo = ["abordados", "respostas", "autorizacoes", "entregas", "propostas"][i];
      for (const nome of lista.values()) relatorioServico(nome)[campo]++;
    }
    if (fechado) {
      const contrato = contratoDoLead(lead);
      const nome = servicoCanonico(contrato.servico) || "Serviço não informado";
      const servico = relatorioServico(nome);
      if (enviadas.has(chave(nome))) servico.fechadosEntreAbordados++;
      for (const destino of [total, nicho, servico]) somarContrato(destino, contrato);
    }
  }
  const ordenar = (a, b) => a.nome.localeCompare(b.nome, "pt-BR");
  return {
    total,
    nichos: Array.from(nichos.values()).sort(ordenar),
    aberturas: Array.from(aberturas.values()).sort((a, b) => a.nicho.localeCompare(b.nicho, "pt-BR") || ordenar(a, b)),
    servicos: Array.from(servicos.values()).sort(ordenar),
  };
}
