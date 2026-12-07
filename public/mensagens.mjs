export function mensagensDaConversa(registros) {
  if (!Array.isArray(registros)) return [];
  const mensagens = [];
  const indices = new Map();
  for (const mensagem of registros) {
    if (!mensagem || typeof mensagem !== "object") continue;
    const chave = mensagem.id ? mensagem.autor + ":" + mensagem.id : "";
    if (!chave || !indices.has(chave)) {
      if (chave) indices.set(chave, mensagens.length);
      mensagens.push(mensagem);
      continue;
    }
    const indice = indices.get(chave);
    if (mensagens[indice].origem === "espelho" && mensagem.origem !== "espelho") mensagens[indice] = mensagem;
  }
  return mensagens;
}

export function origemMensagem(mensagem) {
  if (mensagem.autor === "cliente") return ["lead", mensagem.tipo === "recepcao" ? "Recepção automática do lead" : "Lead"];
  switch (mensagem.origem) {
    case "fallback": return ["ia", "Mensagem padrão após falha da IA"];
    case "ia": return ["ia", "IA"];
    case "manual": return ["manual", "Envio manual pelo CRM"];
    case "fila": return ["fila", "Fila de disparo"];
    case "automacao": return ["automacao", "Retorno automático"];
    case "espelho": return ["espelho", "WhatsApp · origem não confirmada"];
    default: return ["legado", "DR Sistemas · origem não registrada"];
  }
}
