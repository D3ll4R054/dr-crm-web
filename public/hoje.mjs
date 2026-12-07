import { contratoDoLead } from "./contrato.mjs";
import { mensagensDaConversa } from "./mensagens.mjs";
import { estadoIA, modeloLead } from "./lead.mjs";

const calendario = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

function instante(valor) {
  if (typeof valor?.toMillis === "function") return valor.toMillis();
  if (Number.isFinite(valor?._seconds)) return valor._seconds * 1000;
  if (typeof valor === "number") return valor;
  return valor ? Date.parse(valor) : NaN;
}

function dia(valor) {
  const ms = instante(valor);
  if (!Number.isFinite(ms)) return "";
  const partes = Object.fromEntries(calendario.formatToParts(ms).map(({type, value}) => [type, value]));
  return [partes.year, partes.month, partes.day].join("-");
}

function diaMensagem(valor) {
  const br = /^(\d{2})\/(\d{2})\/(\d{4})(?:\b|,)/.exec(valor || "");
  if (br) return [br[3], br[2], br[1]].join("-");
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor || "")) return valor;
  return dia(valor);
}

export function resumirHoje(leads, agora = Date.now()) {
  const hoje = dia(agora);
  const mes = hoje.slice(0, 7);
  const resumo = { aguardando: 0, retornos: 0, vencidos: 0, enviados: 0, recebidos: 0,
    automaticos: 0, fechadoMes: 0, semDataFechamento: 0, criticos: [] };

  for (const lead of leads) {
    const ficha = modeloLead(lead);
    const falha = estadoIA(lead) === "Erro/Falha";
    const pendente = !lead.naoContatar && ficha.etapa !== "perdido" && (falha || lead.transbordoPendente || lead.aguardandoPessoa);
    if (pendente) resumo.aguardando++;
    if (ficha.etapa === "fechado") {
      const fechamento = dia(lead.fechadoEm);
      if (!fechamento) resumo.semDataFechamento++;
      if (fechamento && fechamento.slice(0, 7) === mes) resumo.fechadoMes += contratoDoLead(lead).valor;
    }

    const agendamentos = [lead.oportunidade, ...Object.values(lead.outrasOportunidades || {})]
      .filter(o => o && !["fechado", "perdido"].includes(o.etapa) && (!o.encerramento || o.etapa === "adiado"))
      .map(o => dia(o.quando)).filter(Boolean);
    if (ficha.retorno && ficha.etapa !== "fechado") agendamentos.push(ficha.retorno.data);
    const retornoHoje = !lead.naoContatar && ficha.etapa !== "perdido" && agendamentos.includes(hoje);
    const vencido = !lead.naoContatar && ficha.etapa !== "perdido" && agendamentos.some(data => data < hoje);
    if (retornoHoje) resumo.retornos++;
    if (vencido) resumo.vencidos++;

    const ultimoContato = instante(lead.ultimoContatoEm);
    const ultimaResposta = instante(lead.respostaRecebidaEm);
    const parado = !lead.naoContatar && ficha.etapa === "contatado" &&
      agora - ultimoContato >= 48 * 3600000 && !(ultimaResposta >= ultimoContato);
    if (pendente || vencido || parado) {
      const prioridade = pendente ? falha ? 0 : 1 : vencido ? 2 : 3;
      const razao = pendente ? falha ? "Falha da IA" : lead.transbordoPendente ? "Aguardando atendimento humano" :
        "Aguardando resposta pessoal" : vencido ? "Retorno vencido" : "Sem resposta há 48h ou mais";
      const desde = pendente ? instante(lead.pendenteDesde) || instante(lead.ultimaInteracaoEm) :
        vencido ? Date.parse(agendamentos.sort()[0]) : ultimoContato;
      resumo.criticos.push({ id: lead.id, nome: ficha.nome, telefone: ficha.telefone, prioridade, razao, desde });
    }

    for (const msg of mensagensDaConversa(lead.chatMensagens)) {
      if (diaMensagem(msg.dataHora) !== hoje) continue;
      if (msg.autor === "dr_sistemas") resumo.enviados++;
      if (msg.autor === "cliente") {
        if (msg.tipo === "recepcao") resumo.automaticos++;
        else resumo.recebidos++;
      }
    }
  }

  resumo.criticos.sort((a, b) => a.prioridade - b.prioridade || (a.desde || Infinity) - (b.desde || Infinity));
  resumo.criticos = resumo.criticos.slice(0, 5);
  return resumo;
}
