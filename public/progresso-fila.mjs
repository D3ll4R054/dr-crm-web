export function acompanharFila(consultar, sessaoAtiva) {
  const painel = document.getElementById("painel-progresso-fila");
  const campo = nome => document.getElementById("progresso-fila-" + nome);
  const fechar = campo("fechar");
  const atualizar = (nome, texto) => { campo(nome).textContent = texto; };
  let ativo = true;
  let prazo = null;
  let consulta;

  painel.classList.remove("hidden");
  fechar.hidden = true;
  for (const nome of ["posicao", "empresa", "numero", "tempo"]) atualizar(nome, "");
  atualizar("status", "Preparando a fila…");

  const etiquetas = {
    preparando: "Preparando a fila…",
    aguardando: "Aguardando o próximo envio.",
    verificando: "Verificando o lead.",
    enviando: "Enviando pelo WhatsApp…",
  };

  function atualizarTempo() {
    if (prazo === null) { atualizar("tempo", ""); return; }
    const segundos = Math.max(0, Math.ceil((prazo - performance.now()) / 1000));
    atualizar("tempo", segundos ? "Próximo envio em " +
      String(Math.floor(segundos / 60)).padStart(2, "0") + ":" + String(segundos % 60).padStart(2, "0")
      : "Aguardando confirmação do servidor…");
  }

  function concluir(mensagem) {
    ativo = false;
    clearTimeout(consulta);
    clearInterval(relogio);
    atualizar("tempo", "");
    if (!sessaoAtiva()) { painel.classList.add("hidden"); return; }
    atualizar("status", mensagem);
    fechar.hidden = false;
    fechar.onclick = () => painel.classList.add("hidden");
  }

  async function consultarEstado() {
    if (!sessaoAtiva()) { concluir(""); return; }
    try {
      const { data } = await consultar();
      if (!ativo || !sessaoAtiva()) return;
      const estado = data.estado;
      prazo = estado?.proximoEm == null ? null : performance.now() + Math.max(0, estado.proximoEm - data.agora);
      if (estado?.atual) {
        atualizar("posicao", `Lead ${estado.atual} de ${estado.total} · ${estado.enviados} enviados`);
        atualizar("empresa", estado.empresa || "Empresa não informada");
        atualizar("numero", estado.numero ? "Número: " + estado.numero : "");
      }
      atualizar("status", etiquetas[estado?.fase] || "Aguardando resumo da fila…");
    } catch {
      if (ativo && sessaoAtiva()) {
        prazo = null;
        atualizar("status", "Progresso indisponível. Tentando consultar novamente…");
      }
    } finally {
      if (ativo) {
        atualizarTempo();
        consulta = setTimeout(consultarEstado, 1000);
      }
    }
  }

  const relogio = setInterval(atualizarTempo, 250);
  consultarEstado();
  return concluir;
}
