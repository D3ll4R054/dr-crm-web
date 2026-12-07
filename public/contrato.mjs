import { modeloLead } from "./lead.mjs";

function dataValida(valor) {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const data = new Date(valor + "T00:00:00Z");
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

export function validarContrato(dados) {
  const servico = String(dados.servico || "").trim();
  const valor = Number(dados.valor);
  if (!servico || servico.length > 150) throw Error("Informe o serviço contratado (até 150 caracteres).");
  if (!["pontual", "recorrente"].includes(dados.cobranca)) throw Error("Escolha o modelo de cobrança.");
  if (!Number.isSafeInteger(Math.round(valor * 100)) || valor < 0.01) throw Error("Informe um valor positivo.");
  if (!dataValida(dados.inicio) || !dataValida(dados.proximoAcompanhamento)) {
    throw Error("Informe as datas de início e de acompanhamento ou renovação.");
  }
  if (dados.proximoAcompanhamento < dados.inicio) throw Error("O acompanhamento deve ocorrer a partir da data de início.");
  return { servico, cobranca: dados.cobranca, valor: Math.round(valor * 100) / 100,
    inicio: dados.inicio, proximoAcompanhamento: dados.proximoAcompanhamento };
}

export function contratoDoLead(lead) {
  if (lead.contrato) {
    try { return validarContrato(lead.contrato); }
    catch { /* Exibe os dados comerciais existentes até a regularização. */ }
  }
  const ficha = modeloLead(lead);
  return {
    servico: ficha.servico || lead.vendaRegistradaOferta || "",
    cobranca: lead.tipoReceita === "pontual" ? "pontual" : "recorrente",
    valor: ficha.valorEstimado,
    inicio: "",
    proximoAcompanhamento: ficha.retorno?.data || "",
  };
}
