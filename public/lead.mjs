export const ETAPAS_LEAD = Object.freeze({
  novo: "Novo lead", contatado: "Abordado", negociacao: "Em Conversa",
  proposta: "Proposta", fechado: "Fechado", perdido: "Perdido",
});
export const STATUS_SITE = Object.freeze({
  sem_site: "Sem site", com_site: "Possui site", a_verificar: "A verificar",
});

const texto = valor => typeof valor === "string" ? valor.trim() : "";
const generico = /^(?:contato\s+whats\s?app|whats\s?app|contato|cliente|lead)(?:\s*[#:+-]?\s*[\d().\s-]+)?$/i;
const origemComoNicho = /^(?:sincronizado|contato espontâneo) whatsapp$/i;
const dominioIntermediario = /(^|\.)(instagram\.com|facebook\.com|fb\.com|linktr\.ee|wa\.me|whatsapp\.com|bit\.ly|tiktok\.com|linkedin\.com|google\.com|goo\.gl)$/i;

export function numeroLead(valor) {
  const digitos = texto(valor).replace(/\D/g, "");
  if (/^55[1-9]\d{9,10}$/.test(digitos)) return digitos;
  return /^[1-9]\d{9,10}$/.test(digitos) ? "55" + digitos : "";
}

export function urlLead(valor) {
  const entrada = texto(valor);
  try {
    const url = new URL(entrada.includes("://") ? entrada : "https://" + entrada);
    if (/^https?:$/.test(url.protocol) && url.hostname.includes(".") && !url.username && !url.password) return url.href;
  } catch { /* Entrada sem URL utilizável. */ }
  return "";
}

export function siteDoLead(lead) {
  const url = urlLead(lead.website);
  const linkProprio = url && !dominioIntermediario.test(new URL(url).hostname);
  // Confirmação posterior pelo cliente prevalece sobre a classificação da fonte.
  const declarado = lead.siteDeclarado;
  const status = ["com_site", "sem_site"].includes(declarado) ? declarado :
    Object.hasOwn(STATUS_SITE, lead.statusSite) ? lead.statusSite :
    linkProprio || (!url && lead.siteFonte === "site") ? "com_site" : "a_verificar";
  return { status, url: status !== "sem_site" && linkProprio ? url : "", linkCadastrado: url };
}

export function nomeEnriquecido(lead) {
  const nome = texto(lead.nome);
  return Boolean(nome && !generico.test(nome) && !/^[\d\s()+.-]+$/.test(nome));
}

export const RESPOSTA_FALLBACK_IA = "Recebemos sua mensagem. Uma pessoa da nossa equipe vai continuar o atendimento por aqui.";

export function iaBloqueada(lead) {
  return Boolean(lead.pausaPiloto || lead.naoContatar || lead.statusFunil === "perdido");
}

export function estadoIA(lead) {
  if (lead.iaFalha ?? /IA local não gerou|Conferir envio da resposta no WhatsApp/i.test(texto(lead.tarefaComercial))) {
    return "Erro/Falha";
  }
  return lead.iaAutoAtiva === false || iaBloqueada(lead) ||
    lead.transbordoPendente || lead.aguardandoPessoa ? "Pausada/Humano" : "Ativa";
}

function dataValida(data) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return false;
  const momento = new Date(data + "T00:00:00Z");
  return Number.isFinite(momento.getTime()) && momento.toISOString().slice(0, 10) === data;
}

export function modeloLead(lead) {
  const telefone = texto(lead.telefone);
  const numero = numeroLead(telefone);
  const precisaEnriquecimento = !nomeEnriquecido(lead);
  const nicho = texto(lead.categoria);
  const cidade = texto(lead.cidade) || texto(lead.cidadeBusca);
  const valor = Number(lead.valorEstimado);
  const data = texto(lead.dataRetorno);
  const hora = texto(lead.horaRetorno);
  return {
    nome: precisaEnriquecimento ? (telefone ? "Contato " + telefone : "Lead sem identificação") : texto(lead.nome),
    precisaEnriquecimento,
    telefone,
    numero,
    whatsapp: !numero ? "desconhecido" : lead.whatsappVerificado?.numero === numero ?
      (lead.whatsappVerificado.existe ? "confirmado" : "sem-wa") :
      lead.id === "wa_" + numero ? "confirmado" : "desconhecido",
    nicho: origemComoNicho.test(nicho) ? "" : nicho,
    cidade,
    site: siteDoLead(lead),
    servico: texto(lead.servicoInteresse) || texto(lead.oportunidade?.oferta),
    valorEstimado: Number.isFinite(valor) && valor >= 0 ? valor : 0,
    etapa: Object.hasOwn(ETAPAS_LEAD, lead.statusFunil) ? lead.statusFunil : "novo",
    retorno: dataValida(data) ? { data, hora: /^([01]\d|2[0-3]):[0-5]\d$/.test(hora) ? hora : "" } : null,
    ia: estadoIA(lead),
  };
}

export function formatarRetornoLead(lead) {
  const retorno = modeloLead(lead).retorno;
  if (!retorno) return "A definir";
  return retorno.data.split("-").reverse().join("/") + (retorno.hora ? " às " + retorno.hora : "");
}

export function temDadosParaScore(lead) {
  const dados = modeloLead(lead);
  return !dados.precisaEnriquecimento && Boolean(dados.numero && dados.nicho);
}

export function ehCelularBrasil(telefone) {
  const d = texto(telefone).replace(/\D/g, "");
  const semDdi = d.startsWith("55") && d.length >= 12 ? d.slice(2) : d;
  if (semDdi.length === 11 && semDdi[2] === "9") return true;
  if (semDdi.length === 10 && ["6", "7", "8", "9"].includes(semDdi[2])) return true;
  return false;
}

function ehNichoAltaDependenciaTI(lead) {
  const texto = `${lead.categoria || ""} ${lead.nome || ""}`.toLowerCase();
  const palavrasChaveTI = [
    "clínica", "clinica", "odontol", "dentista", "médic", "medic", "psicól", "psicol",
    "laboratório", "laboratorio", "farmácia", "farmacia", "advocacia", "advogado",
    "contabilidade", "contador", "imobiliária", "imobiliaria", "seguros", "consultoria",
    "despachante", "arquitetura", "engenharia", "oficina", "autopeças", "autopecas",
    "concessionária", "construtora", "supermercado", "veterinária", "veterinaria",
    "escola", "indústria", "industria", "transportadora", "gráfica", "grafica", "ótica", "otica"
  ];
  return palavrasChaveTI.some((p) => texto.includes(p));
}

export function calcularScoreComercial(lead, cfg = {}) {
  if (!temDadosParaScore(lead)) return null;
  let score = 0;
  if (siteDoLead(lead).status === "sem_site") score += Number(cfg.pesoSemSite ?? 40);
  if (ehCelularBrasil(lead.telefone)) score += Number(cfg.pesoCelular ?? 30);
  if (ehNichoAltaDependenciaTI(lead)) score += Number(cfg.pesoNicho ?? 15);
  if (Number(lead.totalAvaliacoes || 0) >= 10) score += Number(cfg.pesoAvaliacoes ?? 15);
  return Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : null;
}

