export const ALERTA_TRANSBORDO_PADRAO =
  '🔔 *LEAD QUENTE • {marca}*\n*Empresa:* {empresa}\n*Contato:* {telefone}\n*Oferta:* {oferta}\n*Msg:* "{mensagem}"';

export const CAMPOS_PESOS = Object.freeze({
  pesoSemSite: "cfg-peso-sem-site",
  pesoCelular: "cfg-peso-celular",
  pesoNicho: "cfg-peso-nicho",
  pesoAvaliacoes: "cfg-peso-avaliacoes",
});

export function validarPesos(pesos) {
  const valores = Object.keys(CAMPOS_PESOS).map(chave => pesos?.[chave]);
  if (valores.some(valor => !Number.isInteger(valor) || valor < 0 || valor > 100)) {
    throw Error("Preencha os quatro pesos com números inteiros entre 0 e 100.");
  }
  const total = valores.reduce((soma, valor) => soma + valor, 0);
  if (total !== 100) throw Error(`Os pesos somam ${total} pontos. Ajuste o total para 100.`);
  return Object.fromEntries(Object.keys(CAMPOS_PESOS).map((chave, i) => [chave, valores[i]]));
}

export function preencherTemplateFila(texto, lead = {}, config = {}, escolher = opcoes => opcoes[Math.floor(Math.random() * opcoes.length)]) {
  const dados = {
    empresa: lead.nome || "", decisor: lead.decisor || "", oferta: lead.ofertaSugerida || "nossas soluções",
    assinatura: config.assinatura || config.nomeMarca || "Consultor", marca: config.nomeMarca || "CRM B2B",
    cidade: lead.cidade || lead.cidadeBusca || config.cidadePadrao || "",
  };
  return String(texto || "").replace(/\{([^{}|]+\|[^{}]+)\}/g, (_, grupo) => {
    const opcoes = grupo.split("|").map(opcao => opcao.trim()).filter(Boolean);
    return opcoes.length ? escolher(opcoes) : "";
  }).replace(/\{(empresa|decisor|oferta|assinatura|marca|cidade)\}/gi,
    (_, chave) => dados[chave.toLowerCase()]).replace(/[ \t]+([!?,.])/g, "$1").trim();
}

export function preencherAlertaTransbordo(template, lead = {}, config = {}, mensagem = "") {
  const dados = { marca: config.nomeMarca || "CRM B2B", empresa: lead.nome || "", telefone: lead.telefone || "",
    oferta: lead.ofertaSugerida || "", mensagem };
  return (String(template || "").trim() || ALERTA_TRANSBORDO_PADRAO)
    .replace(/\{(marca|empresa|telefone|oferta|mensagem)\}/gi, (_, chave) => dados[chave.toLowerCase()]);
}

export function mensagemFollowup(passo, oferta = "nossa conversa") {
  if (passo.tipo === "feedback") return "Oi! Na prévia que te enviei, os serviços em destaque são os que vocês querem divulgar?";
  return passo.etapa === 1
    ? `Oi! Posso retomar nossa conversa sobre ${oferta}?`
    : "Vou deixar por aqui. Se quiser retomar mais pra frente, pode me chamar nesta conversa.";
}
