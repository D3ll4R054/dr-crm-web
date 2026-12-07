import { acompanharFila } from "./progresso-fila.mjs";
import { CAMPOS_PESOS, validarPesos, preencherTemplateFila, preencherAlertaTransbordo, mensagemFollowup } from "./configuracao.mjs";
import { consolidarRelatorios } from "./relatorios.mjs";
import { contratoDoLead, validarContrato } from "./contrato.mjs";
import { mensagensDaConversa, origemMensagem } from "./mensagens.mjs";
import { resumirHoje } from "./hoje.mjs";
import { ETAPAS_LEAD, STATUS_SITE, modeloLead, siteDoLead, nomeEnriquecido, urlLead, estadoIA, iaBloqueada, RESPOSTA_FALLBACK_IA, formatarRetornoLead, calcularScoreComercial, ehCelularBrasil } from "./lead.mjs";
import {faseAtual,tarefasEntrega} from "./entregas.mjs";
import {oportunidade,indiceDuplicados} from "./operacao.mjs";
import categoriasBR from "./nichos.mjs";
import {auth,signOut,onAuthStateChanged,getFirestore,getFunctions,httpsCallable,collection,doc,onSnapshot,updateDoc,deleteDoc,arrayUnion,serverTimestamp,runTransaction,Timestamp} from "./local.mjs";
    let currentUser = null;
    let workspaceId = null;
    let configDaSessao = {};
    let podeConfigurar = false;
    let pararEscuta = null;
    const nomesMaps = new Map();
    const leadsMap = new Map();
    const selecionadosSet = new Set();
    let filaCadencia = [];
    let indiceCadencia = 0;
    let leadSelecionadoId = null;
    let draggedLeadId = null;
    let confirmarExclusaoPendente = false;
    let ultimaBuscaParams = null;
    let ultimoNextPageToken = null;
    const normalizarBusca = texto => texto.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
    const NICHOS_GOOGLE = categoriasBR.map(nome => ({grupo:"Categorias",nome,termo:nome}));
    const db = getFirestore();
    const functions = getFunctions();

    const criarLeadManual = httpsCallable(functions, "criarLeadManual");
    const formularioManual = document.getElementById("form-lead-manual");
    const janelaManual = document.getElementById("manual-modal");
    const avisoManual = document.getElementById("manual-aviso");
    const salvarManual = formularioManual.querySelector('[type="submit"]');
    let idCadastroManual;
    const abrirManual = () => {
      janelaManual.classList.remove("hidden");
      document.getElementById("manual-nome").focus();
    };
    const fecharManual = () => {
      if (salvarManual.disabled) return;
      formularioManual.reset();
      idCadastroManual = null;
      avisoManual.textContent = "";
      janelaManual.classList.add("hidden");
    };
    for (const id of ["btn-novo-lead-manual","btn-novo-manual-sidebar"]) document.getElementById(id).onclick = abrirManual;
    for (const id of ["btn-fechar-manual","btn-cancelar-manual"]) document.getElementById(id).onclick = fecharManual;
    formularioManual.onsubmit = async event => {
      event.preventDefault();
      if (salvarManual.disabled) return;
      salvarManual.disabled = true;
      avisoManual.textContent = "Salvando lead…";
      try {
        if (!auth.currentUser) throw Error("Sua sessão expirou. Entre novamente para cadastrar.");
        idCadastroManual ||= doc(collection(db,"tenants",auth.currentUser.uid,"leads")).id;
        const dados = { cadastroId: idCadastroManual };
        for (const campo of ["nome","telefone","categoria","cidade","decisor","endereco","website"])
          dados[campo] = document.getElementById("manual-"+campo).value.trim();
        const agencia = workspaceId;
        const usuario = currentUser;
        const {data} = await criarLeadManual(dados);
        if (agencia !== workspaceId || usuario !== currentUser) return;
        idCadastroManual = null;
        formularioManual.reset();
        janelaManual.classList.add("hidden");
        avisoManual.textContent = "";
        try {
          if (!leadsMap.has(data.id)) await relerBase(agencia);
          if (agencia !== workspaceId || usuario !== currentUser) return;
          if (!leadsMap.has(data.id)) throw Error("Registro ainda indisponível para leitura.");
          showToast("Lead cadastrado na base e no funil.");
        } catch (err) { showToast("Cadastro salvo. Falha ao carregar a ficha: "+err.message,"erro"); }
      } catch (err) {
        avisoManual.textContent = "Cadastro não confirmado. " + err.message;
      } finally { salvarManual.disabled = false; }
    };

    const buscarLeadsOSM = httpsCallable(functions, "buscarLeadsOSM");
    const gerarAbordagemLead = httpsCallable(functions, "gerarAbordagemLead");
    const gerarRelatorioVisitaTI = httpsCallable(functions, "gerarRelatorioVisitaTI");
    const gerarBriefingPiloto = httpsCallable(functions, "gerarBriefingPiloto");
    const gerarLandingPagePiloto = httpsCallable(functions, "gerarLandingPagePiloto");
    const gerarPropostaComercial = httpsCallable(functions, "gerarPropostaComercial");
    const quebrarObjecaoLead = httpsCallable(functions, "quebrarObjecaoLead");
    const enviarWhatsappEvolution = httpsCallable(functions, "enviarWhatsappEvolution");
    const dispararFilaWhatsapp = httpsCallable(functions, "dispararFilaWhatsapp", {timeout:540000});
    const executarFollowupAutomatico = httpsCallable(functions, "executarFollowupAutomatico");
    const testarConexaoEvolution = httpsCallable(functions, "testarConexaoEvolution");
    const gerarQrCodeWhatsapp = httpsCallable(functions, "gerarQrCodeWhatsapp");
    const convidarMembroEquipe = httpsCallable(functions, "convidarMembroEquipe");
    const superAdminListarTenants = httpsCallable(functions, "superAdminListarTenants");
    const superAdminAlterarStatusTenant = httpsCallable(functions, "superAdminAlterarStatusTenant");
    const sincronizarChatsEvolution = httpsCallable(functions, "sincronizarChatsEvolution");

    // Navegação Sub-Abas Configuração
    document.querySelectorAll(".cfgtab-btn").forEach((btn) => {
      btn.onclick = () => {
        const alvo = btn.dataset.cfgtab;
        document.querySelectorAll(".cfgtab-btn").forEach((b) => {
          const ativo = b.dataset.cfgtab === alvo;
          b.className = ativo
            ? "cfgtab-btn px-3 py-2 rounded-lg font-semibold brand-bg transition"
            : "cfgtab-btn px-3 py-2 rounded-lg font-semibold text-slate-400 hover:text-white transition";
        });
        document.querySelectorAll(".cfgpanel").forEach((p) => {
          p.classList.toggle("hidden", p.id !== `cfgpanel-${alvo}`);
        });
      };
    });

    function obterConfig() {
      const padrao = {
        onboardingConcluido: false,
        nomeMarca: "DR Sistemas",
        sloganMarca: "Sites • Google Ads • IA",
        iniciaisMarca: "DR",
        corTema: "#10b981",
        logoUrl: "",
        assinatura: "Felipe da DR Sistemas",
        labelClientes: "Clientes Ativos",
        catalogoServicos: [
          {
            id: "srv_site",
            nome: "Site Piloto Gratuito",
            valor: 1200,
            recorrencia: "pontual",
            gatilho: "sem_site",
            prompt: "Ofereça a criação de um projeto piloto exclusivo do site profissional sem custo para avaliação.",
            ativo: true,
          },
          {
            id: "srv_ads",
            nome: "Google Ads (Tráfego Pago)",
            valor: 800,
            recorrencia: "recorrente",
            gatilho: "com_site",
            prompt: "Ofereça gestão estratégica de campanhas no Google Ads para colocar a empresa no topo das pesquisas locais.",
            ativo: true,
          },
        ],
        tomIa: "consultivo",
        limiteMsgsIaPorLead: 6,
        gatilhosTransbordo: "orçamento, reunião, visita, preço, valor, falar com responsável, fechar, contratar",
        baseConhecimentoIa: "",
        promptAtendimentoWebhook: "",
        condicoesProposta: "",
        evolutionUrl: "",
        evolutionApiKey: "",
        evolutionInstance: workspaceId ? "tenant_" + workspaceId : "",
        jitterMinSeg: 18,
        jitterMaxSeg: 35,
        limiteDiarioDisparos: 80,
        horarioInicio: "08:00",
        horarioFim: "18:30",
        simularDigitando: true,
        permitirSabado: true,
        templateFila1: "{Olá|Oi|Tudo bem?}! Sou o {assinatura}. Vi a ficha da {empresa} no Google. Posso preparar uma prévia gratuita de um site com os serviços de vocês?",
        templateFila2: "{Olá|Oi}! Aqui é o {assinatura}. Tenho uma ideia para divulgar a {empresa} nas buscas do Google. Posso te mandar um exemplo de anúncio?",
        followupDias1: 2,
        followupDias2: 5,
        followupAutoAtivo: false,
        moverNegociacaoAoResponder: true,
        colNovo: "Novo Lead",
        colContatado: "Abordado",
        colNegociacao: "Negociação",
        colProposta: "Proposta",
        colFechado: ETAPAS_LEAD.fechado,
        whatsappAlerta: "",
        templateAlertaTransbordo: "🔔 *LEAD QUENTE • {marca}*\nEmpresa: {empresa} ({telefone})\nOferta: {oferta}\nMsg: {mensagem}",
        pesoSemSite: 40,
        pesoCelular: 30,
        pesoNicho: 15,
        pesoAvaliacoes: 15,
        cidadePadrao: "Londrina, PR",
        nichosExtras: "",
        meta: 10000,
        pix: "",
      };
      try {
        return { ...padrao, ...configDaSessao };
      } catch {
        return padrao;
      }
    }

    function aplicarTemaWhiteLabel() {
      const cfg = obterConfig();
      const cor = cfg.corTema || "#10b981";
      document.documentElement.style.setProperty("--brand-primary", cor);
      document.documentElement.style.setProperty("--brand-hover", cor);
      document.documentElement.style.setProperty("--brand-soft", cor + "26");
      document.documentElement.style.setProperty("--brand-border", cor + "55");

      document.title = `${cfg.nomeMarca || "CRM"} • Plataforma B2B`;
      const sideName = document.getElementById("sidebar-brand-name");
      const sideSlogan = document.getElementById("sidebar-brand-slogan");
      const sideLogo = document.getElementById("sidebar-logo-box");
      const loginLogo = document.getElementById("login-logo-box");
      const loginTitle = document.getElementById("login-brand-title");

      if (sideName) sideName.textContent = cfg.nomeMarca || "DR Sistemas";
      if (sideSlogan) sideSlogan.textContent = cfg.sloganMarca || "";
      if (loginTitle) loginTitle.textContent = `${cfg.nomeMarca || "CRM"} • Plataforma B2B`;

      if (cfg.logoUrl) {
        if (sideLogo) sideLogo.innerHTML = `<img src="${escaparHtml(enderecoWeb(cfg.logoUrl))}" class="w-full h-full object-cover" />`;
        if (loginLogo) loginLogo.innerHTML = `<img src="${escaparHtml(enderecoWeb(cfg.logoUrl))}" class="w-full h-full object-cover" />`;
      } else {
        const ini = (cfg.iniciaisMarca || "DR").toUpperCase();
        if (sideLogo) sideLogo.textContent = ini;
        if (loginLogo) loginLogo.textContent = ini;
      }

      const lblCli = document.getElementById("label-nav-clientes");
      if (lblCli) lblCli.textContent = cfg.labelClientes || "Clientes Ativos";

      // Atualiza nomes das colunas Kanban
      const mapCols = {
        novo: cfg.colNovo || "Novo Lead",
        contatado: cfg.colContatado || "Abordado",
        negociacao: cfg.colNegociacao && cfg.colNegociacao !== "Negociação" ? cfg.colNegociacao : ETAPAS_LEAD.negociacao,
        proposta: cfg.colProposta || "Proposta",
        fechado: cfg.colFechado && cfg.colFechado !== "Fechado" ? cfg.colFechado : ETAPAS_LEAD.fechado,
      };
      Object.entries(mapCols).forEach(([k, label]) => {
        const headerSpan = document.querySelector(`[data-col="${k}"] span.uppercase`);
        if (headerSpan) headerSpan.textContent = label;
      });

      const inputCidade = document.getElementById("input-cidade");
      if (inputCidade && !inputCidade.value && cfg.cidadePadrao) {
        inputCidade.value = cfg.cidadePadrao;
      }

      const ativos = (cfg.catalogoServicos || []).filter((s) => s.ativo !== false).map((s) => s.nome);
      const elSub = document.getElementById("page-subtitle");
      if (elSub) elSub.textContent = ativos.length ? `Frentes ativas: ${ativos.join(" • ")}` : "Configure seus serviços";

      document.getElementById("cadencia-min-seg").value = cfg.jitterMinSeg || 18;
      document.getElementById("cadencia-max-seg").value = cfg.jitterMaxSeg || 35;

      // Atualiza Webhook exclusivo com ?tenant=
      if (currentUser) {
        const whInput = document.getElementById("cfg-webhook-url");
        if (whInput) {
          whInput.value = `${location.origin}/api/webhook?tenant=${encodeURIComponent(workspaceId)}`;
        }
      }
    }

    function renderizarEditorCatalogo(catalogo) {
      const box = document.getElementById("lista-catalogo-servicos");
      box.innerHTML = "";
      catalogo.forEach((srv, idx) => {
        const row = document.createElement("div");
        row.className = "bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3";
        row.innerHTML = `
          <div class="grid sm:grid-cols-12 gap-2.5 items-center">
            <div class="sm:col-span-4">
              <label class="text-[10px] text-slate-400 block">Nome do Serviço / Oferta</label>
              <input type="text" data-field="nome" value="${escaparHtml(srv.nome || "")}" class="srv-input w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-semibold" />
            </div>
            <div class="sm:col-span-2">
              <label class="text-[10px] text-slate-400 block">Valor Padrão (R$)</label>
              <input type="number" data-field="valor" value="${escaparHtml(srv.valor || 0)}" class="srv-input w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-emerald-400 font-bold" />
            </div>
            <div class="sm:col-span-2">
              <label class="text-[10px] text-slate-400 block">Cobrança</label>
              <select data-field="recorrencia" class="srv-input w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200">
                <option value="pontual" ${srv.recorrencia === "pontual" ? "selected" : ""}>Projeto Único</option>
                <option value="recorrente" ${srv.recorrencia === "recorrente" ? "selected" : ""}>Mensal (MRR)</option>
              </select>
            </div>
            <div class="sm:col-span-3">
              <label class="text-[10px] text-slate-400 block">Regra de Sugestão</label>
              <select data-field="gatilho" class="srv-input w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-amber-300">
                <option value="sem_site" ${srv.gatilho === "sem_site" ? "selected" : ""}>Quando NÃO tem site</option>
                <option value="com_site" ${srv.gatilho === "com_site" ? "selected" : ""}>Quando JÁ tem site</option>
                <option value="todos" ${srv.gatilho === "todos" ? "selected" : ""}>Todos os leads</option>
              </select>
            </div>
            <div class="sm:col-span-1 flex justify-end pt-3">
              <button type="button" class="btn-rem-srv px-2.5 py-1.5 rounded-lg bg-rose-500/15 text-rose-400 hover:bg-rose-500/30 font-bold">✕</button>
            </div>
          </div>
          <div class="grid sm:grid-cols-2 gap-2">
            <label class="grid gap-1">Prazo / entrega
              <input type="text" maxlength="80" data-field="prazo" value="${escaparHtml(srv.prazo || "")}" placeholder="Ex.: até 5 dias úteis" class="srv-input rounded-lg bg-slate-900 border border-slate-700 p-2" />
            </label>
            <div class="flex flex-wrap items-center gap-3">
              <label class="flex items-center gap-1"><input type="checkbox" class="srv-ativo" ${srv.ativo !== false ? "checked" : ""}> Ativo</label>
              <label class="flex items-center gap-1"><input type="radio" name="oferta-padrao" class="srv-padrao" ${srv.padrao && srv.ativo !== false ? "checked" : ""} ${srv.ativo === false ? "disabled" : ""}> Oferta padrão</label>
            </div>
          </div>
          <div>
            <label class="text-[10px] text-slate-400 block">Instrução / Pitch deste serviço para a IA</label>
            <input type="text" data-field="prompt" value="${escaparHtml(srv.prompt || "")}" class="srv-input w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200" />
          </div>
        `;
        row.querySelector(".btn-rem-srv").onclick = () => {
          catalogo.splice(idx, 1);
          renderizarEditorCatalogo(catalogo);
          atualizarPreviasConfig();
        };
        row.querySelector(".srv-ativo").onchange = event => {
          srv.ativo = event.currentTarget.checked;
          if (!srv.ativo) srv.padrao = false;
          renderizarEditorCatalogo(catalogo);
          atualizarPreviasConfig();
        };
        row.querySelector(".srv-padrao").onchange = () => {
          for (const servico of catalogo) servico.padrao = servico === srv;
          atualizarPreviasConfig();
        };
        row.querySelectorAll(".srv-input").forEach((inp) => {
          inp.oninput = () => {
            const f = inp.dataset.field;
            catalogo[idx][f] = f === "valor" ? Number(inp.value || 0) : inp.value;
            if (f === "nome") atualizarPreviasConfig();
          };
        });
        box.appendChild(row);
      });
    }

    let catalogoEmEdicao = [];

    document.getElementById("btn-add-servico-catalogo").onclick = () => {
      catalogoEmEdicao.push({
        id: "srv_" + Date.now(),
        nome: "Novo Serviço",
        valor: 500,
        recorrencia: "recorrente",
        gatilho: "todos",
        prompt: "Apresente os benefícios deste serviço para aumentar os resultados do cliente.",
        ativo: true,
      });
      renderizarEditorCatalogo(catalogoEmEdicao);
    };

    document.getElementById("cfg-preset-cor").onchange = (e) => {
      document.getElementById("cfg-cor-tema").value = e.target.value;
    };

    function carregarFormConfig() {
      const cfg = obterConfig();
      document.getElementById("cfg-nome-marca").value = cfg.nomeMarca || "";
      document.getElementById("cfg-slogan-marca").value = cfg.sloganMarca || "";
      document.getElementById("cfg-iniciais-marca").value = cfg.iniciaisMarca || "DR";
      document.getElementById("cfg-cor-tema").value = cfg.corTema || "#10b981";
      document.getElementById("cfg-logo-url").value = cfg.logoUrl || "";
      document.getElementById("cfg-assinatura").value = cfg.assinatura || "";
      document.getElementById("cfg-label-clientes").value = cfg.labelClientes || "Clientes Ativos";
      document.getElementById("cfg-meta").value = cfg.meta || 10000;
      document.getElementById("cfg-pix").value = cfg.pix || "";

      catalogoEmEdicao = JSON.parse(JSON.stringify(cfg.catalogoServicos || []));
      renderizarEditorCatalogo(catalogoEmEdicao);

      document.getElementById("cfg-tom-ia").value = cfg.tomIa || "consultivo";
      document.getElementById("cfg-limite-msgs-ia").value = cfg.limiteMsgsIaPorLead || 6;
      document.getElementById("cfg-gatilhos-transbordo").value = cfg.gatilhosTransbordo || "";
      document.getElementById("cfg-base-conhecimento").value = cfg.baseConhecimentoIa || "";
      document.getElementById("cfg-prompt-webhook").value = cfg.promptAtendimentoWebhook || "";
      document.getElementById("cfg-fallback-ia").value = cfg.respostaFallbackIA || RESPOSTA_FALLBACK_IA;
      document.getElementById("cfg-condicoes-proposta").value = cfg.condicoesProposta || "";

      document.getElementById("cfg-evo-url").value = cfg.evolutionUrl || "";
      document.getElementById("cfg-evo-key").value = cfg.evolutionApiKey || "";
      document.getElementById("cfg-evo-instance").value = cfg.evolutionInstance || "";
      document.getElementById("cfg-jitter-min").value = cfg.jitterMinSeg || 18;
      document.getElementById("cfg-jitter-max").value = cfg.jitterMaxSeg || 35;
      document.getElementById("cfg-limite-diario").value = cfg.limiteDiarioDisparos || 80;
      document.getElementById("cfg-horario-inicio").value = cfg.horarioInicio || "08:00";
      document.getElementById("cfg-horario-fim").value = cfg.horarioFim || "18:30";
      document.getElementById("cfg-simular-digitando").checked = cfg.simularDigitando !== false;
      document.getElementById("cfg-permitir-sabado").checked = cfg.permitirSabado !== false;
      const listaTemplates = document.getElementById("cfg-templates-fila");
      listaTemplates.replaceChildren();
      templatesDaFila(cfg).forEach(adicionarTemplateFila);

      document.getElementById("cfg-fu-dias-1").value = cfg.followupDias1 || 2;
      document.getElementById("cfg-fu-dias-2").value = cfg.followupDias2 || 5;
      document.getElementById("cfg-followup-auto").checked = Boolean(cfg.followupAutoAtivo);
      document.getElementById("cfg-mover-negociacao").checked = cfg.moverNegociacaoAoResponder !== false;
      document.getElementById("cfg-col-novo").value = cfg.colNovo || "Novo Lead";
      document.getElementById("cfg-col-contatado").value = cfg.colContatado || "Abordado";
      document.getElementById("cfg-col-negociacao").value = cfg.colNegociacao || "Negociação";
      document.getElementById("cfg-col-proposta").value = cfg.colProposta || "Proposta";
      document.getElementById("cfg-col-fechado").value = cfg.colFechado && cfg.colFechado !== "Fechado" ? cfg.colFechado : ETAPAS_LEAD.fechado;
      document.getElementById("cfg-whatsapp-alerta").value = cfg.whatsappAlerta || "";
      document.getElementById("cfg-template-alerta").value = cfg.templateAlertaTransbordo || "";

      document.getElementById("cfg-peso-sem-site").value = cfg.pesoSemSite ?? 40;
      document.getElementById("cfg-peso-celular").value = cfg.pesoCelular ?? 30;
      document.getElementById("cfg-peso-nicho").value = cfg.pesoNicho ?? 15;
      document.getElementById("cfg-peso-avaliacoes").value = cfg.pesoAvaliacoes ?? 15;
      document.getElementById("cfg-cidade-padrao").value = cfg.cidadePadrao || "";
      document.getElementById("cfg-nichos-extras").value = cfg.nichosExtras || "";


      aplicarTemaWhiteLabel();
      atualizarPreviasConfig();
      atualizarTotalScore();
    }
    carregarFormConfig();

    // Gerar QR Code WhatsApp dentro do próprio CRM
    document.getElementById("btn-gerar-qrcode").onclick = async () => {
      const btn = document.getElementById("btn-gerar-qrcode");
      btn.disabled = true;
      btn.textContent = "A gerar QR Code...";
      try {
        const res = await gerarQrCodeWhatsapp({
          serverUrl: document.getElementById("cfg-evo-url").value.trim(),
          apiKey: document.getElementById("cfg-evo-key").value.trim(),
          instanceName: document.getElementById("cfg-evo-instance").value.trim() || `tenant_${workspaceId}`,
          webhookUrl: document.getElementById("cfg-webhook-url").value.trim(),
        });
        document.getElementById("cfg-evo-instance").value = res.data.instanceName || "";
        if (res.data.conectado) {
          document.getElementById("box-qrcode-crm").classList.add("hidden");
          document.getElementById("badge-evo-status").textContent = "Conectado (open)";
          showToast("✅ WhatsApp já está conectado nesta instância!");
        } else if (res.data.base64) {
          const src = res.data.base64.startsWith("data:") ? res.data.base64 : `data:image/png;base64,${res.data.base64}`;
          document.getElementById("img-qrcode-wa").src = src;
          document.getElementById("box-qrcode-crm").classList.remove("hidden");
          showToast("Escaneie o QR Code com o WhatsApp!");
        } else {
          showToast("Instância iniciada. Clique em Verificar Status.", "info");
        }
      } catch (err) {
        showToast(err.message, "erro");
      } finally {
        btn.disabled = false;
        btn.textContent = "📷 Conectar / Gerar QR Code";
      }
    };

    document.getElementById("btn-testar-evo").onclick = async () => {
      const btn = document.getElementById("btn-testar-evo");
      const painel = document.getElementById("cfg-diagnostico-evolution");
      const badge = document.getElementById("badge-evo-status");
      btn.disabled = true;
      painel.textContent = "Consultando a instância e o webhook…";
      try {
        const { data } = await testarConexaoEvolution({
          serverUrl: document.getElementById("cfg-evo-url").value.trim(),
          apiKey: document.getElementById("cfg-evo-key").value.trim(),
          instanceName: document.getElementById("cfg-evo-instance").value.trim(),
        });
        const statusInstancia = {
          sem_config: "Preencha a URL da Evolution, a chave e a instância.",
          url_nao_autorizada: "A URL da Evolution deve corresponder à EVOLUTION_URL usada para iniciar o CRM.",
          url_invalida: "O endereço da Evolution é inválido.",
          http_401: "A Evolution recusou a chave da API.",
          http_403: "A Evolution recusou o acesso à instância.",
          http_404: "A instância não foi encontrada na Evolution.",
          indisponivel: "A Evolution não respondeu. Confira o Docker e a URL configurada.",
          close: "WhatsApp desconectado. Use Conectar / Gerar QR Code.",
          connecting: "WhatsApp aguardando conexão. Confira o QR Code.",
        };
        const statusWebhook = {
          nao_consultado: "Aguardando configuração da instância.",
          loopback: "O webhook aponta para localhost ou 127.0.0.1. Esse endereço só aponta para o próprio ambiente que faz a chamada.",
          desativado: "Webhook desativado ou sem destino cadastrado.",
          sem_evento: "Ative o evento MESSAGES_UPSERT no webhook.",
          por_evento: "O CRM usa uma rota única. Desative o sufixo de evento no webhook.",
          docker_local: "Destino local do Docker compatível com o CRM na porta 3081.",
          docker_sem_listener: "Destino Docker configurado, mas o listener local do CRM está desativado.",
          destino_divergente: "O destino diverge da rota local desta agência. Gere a conexão pelo CRM para reaplicar a configuração.",
          configurado: "Webhook habilitado com MESSAGES_UPSERT. Confirme o recebimento com uma mensagem de teste.",
          endereco_invalido: "Endpoint do webhook inválido.",
          resposta_invalida: "A Evolution retornou uma configuração de webhook inválida.",
          indisponivel: "A Evolution não respondeu à consulta do webhook.",
        };
        badge.textContent = data.conectado ? "Conectado" : ["close", "connecting"].includes(data.state) ? "Desconectado" : "Conexão não confirmada";
        if (data.conectado) document.getElementById("box-qrcode-crm").classList.add("hidden");
        const linhas = [
          data.conectado ? "Instância WhatsApp conectada." : statusInstancia[data.state] || "Não foi possível confirmar a conexão (" + data.state + ").",
          "Webhook · " + (statusWebhook[data.webhook.situacao] || "Consulta sem confirmação (" + data.webhook.situacao + ")."),
          ...(data.webhook.destino ? ["Destino · " + data.webhook.destino] : []),
          ...(data.apiLocal ? ["A URL da API é local e só é acessível desse computador. Em modo Docker local, o webhook usa um endereço separado."] : []),
          data.ultimoWebhookEm ? "Última entrada autenticada · " + new Date(data.ultimoWebhookEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) :
            "Nenhuma entrada confirmada para esta instância desde a atualização. Envie uma mensagem de um segundo número e repita o teste.",
        ];
        painel.replaceChildren(...linhas.map(texto => {
          const linha = document.createElement("p");
          linha.textContent = texto;
          return linha;
        }));
      } catch (err) {
        badge.textContent = "Conexão não confirmada";
        painel.textContent = err.message;
      } finally { btn.disabled = false; }
    };

    document.getElementById("btn-copiar-webhook").onclick = async () => {
      await navigator.clipboard.writeText(document.getElementById("cfg-webhook-url").value);
      showToast("URL do Webhook copiada!");
    };

    document.getElementById("btn-rodar-followup-agora").onclick = async () => {
      const btn = document.getElementById("btn-rodar-followup-agora");
      btn.disabled = true;
      try {
        const res = await executarFollowupAutomatico();
        showToast(`Follow-up concluído: ${res.data.processados || 0} lead(s) contatados!`);
      } catch (err) {
        showToast(err.message, "erro");
      } finally {
        btn.disabled = false;
      }
    };

    // Convidar Membro Multi-Tenant
    document.getElementById("btn-convidar-membro").onclick = async () => {
      const nomeMembro = document.getElementById("inv-membro-nome").value.trim();
      const emailMembro = document.getElementById("inv-membro-email").value.trim();
      const roleMembro = document.getElementById("inv-membro-role").value;
      if (!emailMembro) return showToast("Informe o e-mail do membro.", "erro");
      try {
        await convidarMembroEquipe({ nomeMembro, emailMembro, roleMembro });
        document.getElementById("inv-membro-nome").value = "";
        document.getElementById("inv-membro-email").value = "";
        showToast(`Convite registrado para ${emailMembro}! Basta ele entrar com Google.`);
      } catch (err) {
        showToast(err.message, "erro");
      }
    };

    // Super Admin
    async function carregarTenantsSuperAdmin() {
      const tbody = document.getElementById("tabela-superadmin-tenants");
      if (!tbody) return;
      try {
        const res = await superAdminListarTenants();
        const lista = res.data.tenants || [];
        tbody.innerHTML = lista.map((t) => `
          <tr>
            <td class="px-4 py-3 font-bold text-white">${escaparHtml(t.nomeMarca)} <span class="block text-[10px] text-slate-500 font-mono">${escaparHtml(t.tenantId)}</span></td>
            <td class="px-4 py-3 text-slate-300">${escaparHtml(t.ownerEmail || "-")}</td>
            <td class="px-4 py-3 text-emerald-400 font-bold">${escaparHtml(t.totalLeads)}</td>
            <td class="px-4 py-3"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${t.ativo ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"}">${t.ativo ? "ATIVO" : "SUSPENSO"}</span></td>
            <td class="px-4 py-3 text-right">
              <button data-tenant="${escaparHtml(t.tenantId)}" data-ativar="${escaparHtml(!t.ativo)}" class="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white">
                ${t.ativo ? "Suspender" : "Ativar"}
              </button>
            </td>
          </tr>
        `).join("");
        tbody.querySelectorAll("[data-tenant]").forEach(btn => { btn.onclick = () => window.alternarTenant(btn.dataset.tenant,btn.dataset.ativar === "true"); });
      } catch (err) { showToast(err.message,"erro"); }
    }

    window.alternarTenant = async (targetTenantId, ativo) => {
      await superAdminAlterarStatusTenant({ targetTenantId, ativo });
      showToast("Status do cliente atualizado!");
      carregarTenantsSuperAdmin();
    };
    document.getElementById("btn-recarregar-tenants").onclick = carregarTenantsSuperAdmin;

    // Wizard Onboarding
    document.getElementById("btn-abrir-wizard").onclick = () => document.getElementById("wizard-modal").classList.remove("hidden");
    document.getElementById("btn-fechar-wizard").onclick = () => document.getElementById("wizard-modal").classList.add("hidden");
    document.getElementById("btn-concluir-wizard").onclick = async () => {
      const cfgAtual = obterConfig();
      const marca = document.getElementById("wiz-marca").value.trim() || cfgAtual.nomeMarca;
      const ass = document.getElementById("wiz-assinatura").value.trim() || cfgAtual.assinatura;
      const cor = document.getElementById("wiz-cor").value || cfgAtual.corTema;
      const srv1 = document.getElementById("wiz-servico-1").value.trim();
      const cid = document.getElementById("wiz-cidade").value.trim() || cfgAtual.cidadePadrao;

      if (srv1 && catalogoEmEdicao.length > 0) {
        catalogoEmEdicao[0].nome = srv1;
      }

      const novaCfg = {
        ...cfgAtual,
        onboardingConcluido: true,
        nomeMarca: marca,
        iniciaisMarca: marca.slice(0, 2).toUpperCase(),
        assinatura: ass,
        corTema: cor,
        cidadePadrao: cid,
        catalogoServicos: catalogoEmEdicao,
      };
      if (!podeConfigurar) return showToast("Apenas administradores podem salvar configurações.","erro");
      try {
        await httpsCallable(functions, "salvarConfiguracaoAgencia")({config:novaCfg});
      } catch (err) { return showToast("Falha ao salvar: "+err.message,"erro"); }
      configDaSessao = novaCfg;
      carregarFormConfig();
      renderizarTudo();
      document.getElementById("wizard-modal").classList.add("hidden");
      showToast("Workspace White-Label configurado!");
    };

    document.getElementById("form-config").onsubmit = async (e) => {
      e.preventDefault();
      let pesos;
      try { pesos = validarPesos(lerPesosConfig()); }
      catch (err) {
        document.querySelector('[data-cfgtab="score"]').click();
        return showToast(err.message, "erro");
      }
      const novaCfg = {
        onboardingConcluido: true,
        nomeMarca: document.getElementById("cfg-nome-marca").value.trim() || "DR Sistemas",
        sloganMarca: document.getElementById("cfg-slogan-marca").value.trim(),
        iniciaisMarca: (document.getElementById("cfg-iniciais-marca").value.trim() || "DR").toUpperCase(),
        corTema: document.getElementById("cfg-cor-tema").value || "#10b981",
        logoUrl: document.getElementById("cfg-logo-url").value.trim(),
        assinatura: document.getElementById("cfg-assinatura").value.trim() || "Felipe da DR Sistemas",
        labelClientes: document.getElementById("cfg-label-clientes").value.trim() || "Clientes Ativos",
        catalogoServicos: catalogoEmEdicao,
        tomIa: document.getElementById("cfg-tom-ia").value,
        limiteMsgsIaPorLead: Number(document.getElementById("cfg-limite-msgs-ia").value || 6),
        gatilhosTransbordo: document.getElementById("cfg-gatilhos-transbordo").value.trim(),
        baseConhecimentoIa: document.getElementById("cfg-base-conhecimento").value.trim(),
        promptAtendimentoWebhook: document.getElementById("cfg-prompt-webhook").value.trim(),
        respostaFallbackIA: document.getElementById("cfg-fallback-ia").value.trim(),
        condicoesProposta: document.getElementById("cfg-condicoes-proposta").value.trim(),
        evolutionUrl: document.getElementById("cfg-evo-url").value.trim(),
        evolutionApiKey: document.getElementById("cfg-evo-key").value.trim(),
        evolutionInstance: document.getElementById("cfg-evo-instance").value.trim() || "tenant_" + workspaceId,
        jitterMinSeg: Number(document.getElementById("cfg-jitter-min").value || 18),
        jitterMaxSeg: Number(document.getElementById("cfg-jitter-max").value || 35),
        limiteDiarioDisparos: Number(document.getElementById("cfg-limite-diario").value || 80),
        horarioInicio: document.getElementById("cfg-horario-inicio").value || "08:00",
        horarioFim: document.getElementById("cfg-horario-fim").value || "18:30",
        simularDigitando: document.getElementById("cfg-simular-digitando").checked,
        permitirSabado: document.getElementById("cfg-permitir-sabado").checked,
        templatesFila: Array.from(document.querySelectorAll("#cfg-templates-fila fieldset"), (linha) => ({
          nome: linha.querySelector("input").value.trim(),
          texto: linha.querySelector("textarea").value.trim(),
        })).filter(template => template.texto),
        followupDias1: Number(document.getElementById("cfg-fu-dias-1").value || 2),
        followupDias2: Number(document.getElementById("cfg-fu-dias-2").value || 5),
        followupAutoAtivo: document.getElementById("cfg-followup-auto").checked,
        moverNegociacaoAoResponder: document.getElementById("cfg-mover-negociacao").checked,
        colNovo: document.getElementById("cfg-col-novo").value.trim() || "Novo Lead",
        colContatado: document.getElementById("cfg-col-contatado").value.trim() || "Abordado",
        colNegociacao: document.getElementById("cfg-col-negociacao").value.trim() || "Negociação",
        colProposta: document.getElementById("cfg-col-proposta").value.trim() || "Proposta",
        colFechado: document.getElementById("cfg-col-fechado").value.trim() || ETAPAS_LEAD.fechado,
        whatsappAlerta: document.getElementById("cfg-whatsapp-alerta").value.trim(),
        templateAlertaTransbordo: document.getElementById("cfg-template-alerta").value.trim(),
        ...pesos,
        cidadePadrao: document.getElementById("cfg-cidade-padrao").value.trim(),
        nichosExtras: document.getElementById("cfg-nichos-extras").value.trim(),
        meta: Number(document.getElementById("cfg-meta").value || 10000),
        pix: document.getElementById("cfg-pix").value.trim(),
      };
      if (!podeConfigurar) return showToast("Apenas administradores podem salvar configurações.","erro");
      try {
        await httpsCallable(functions, "salvarConfiguracaoAgencia")({config:novaCfg});
      } catch (err) { return showToast("Falha ao salvar: "+err.message,"erro"); }
      configDaSessao = novaCfg;
      carregarFormConfig();
      renderizarTudo();
      showToast("Configurações White-Label salvas e aplicadas!");
    };

    function lerPesosConfig() {
      return Object.fromEntries(Object.entries(CAMPOS_PESOS).map(([chave, id]) => [
        chave, document.getElementById(id).valueAsNumber,
      ]));
    }

    function atualizarTotalScore() {
      const estado = document.getElementById("cfg-total-score");
      const botao = document.getElementById("cfg-recalcular-score");
      try {
        validarPesos(lerPesosConfig());
        estado.textContent = "Total: 100 de 100 pontos";
        estado.className = "font-semibold text-emerald-300";
        botao.disabled = botao.dataset.salvando === "true" || !podeConfigurar;
      } catch (err) {
        estado.textContent = err.message;
        estado.className = "font-semibold text-amber-300";
        botao.disabled = true;
      }
    }

    for (const id of Object.values(CAMPOS_PESOS)) document.getElementById(id).oninput = atualizarTotalScore;
    document.getElementById("cfg-recalcular-score").onclick = async event => {
      const botao = event.currentTarget;
      if (!podeConfigurar || botao.disabled) return;
      const sessao = currentUser, agencia = workspaceId;
      botao.dataset.salvando = "true";
      atualizarTotalScore();
      try {
        const pesos = validarPesos(lerPesosConfig());
        const { data } = await httpsCallable(functions, "salvarPesosScore")({ pesos });
        if (sessao !== currentUser || agencia !== workspaceId) return;
        configDaSessao = { ...configDaSessao, ...data.pesos };
        renderizarTudo();
        const avaliados = Array.from(leadsMap.values()).filter(lead => calcularScoreTI(lead) !== null).length;
        showToast(`Score recalculado para ${avaliados} de ${leadsMap.size} leads. Os demais aguardam dados mínimos.`);
      } catch (err) { showToast(err.message, "erro"); }
      finally {
        delete botao.dataset.salvando;
        atualizarTotalScore();
      }
    };

    function atualizarPreviasConfig() {
      const ler = id => document.getElementById(id).value.trim();
      const config = {
        nomeMarca: ler("cfg-nome-marca") || "DR Sistemas",
        assinatura: ler("cfg-assinatura") || "Felipe da DR Sistemas",
        cidadePadrao: ler("cfg-cidade-padrao") || "Londrina",
      };
      const servicos = catalogoEmEdicao.filter(servico => servico.ativo !== false && servico.nome?.trim());
      const oferta = servicos.find(servico => servico.padrao)?.nome || servicos[0]?.nome || "Sites";
      const exemplo = { nome: "Clínica Horizonte", decisor: "Mariana", telefone: "(43) 90000-0000", ofertaSugerida: oferta };
      for (const bloco of document.querySelectorAll("#cfg-templates-fila fieldset")) {
        const mensagem = bloco.querySelector("textarea").value;
        bloco.querySelector("[data-previa-fila]").textContent = mensagem.trim()
          ? preencherTemplateFila(mensagem, exemplo, config, opcoes => opcoes[0]) : "Digite a mensagem para ver a prévia.";
      }
      document.getElementById("cfg-previa-alerta").textContent =
        preencherAlertaTransbordo(ler("cfg-template-alerta"), exemplo, config, "Gostaria de receber uma proposta.");
      document.getElementById("cfg-previa-followup1").textContent = mensagemFollowup({ etapa: 1 }, oferta);
      document.getElementById("cfg-previa-followup2").textContent = mensagemFollowup({ etapa: 2 }, oferta);
    }
    for (const id of ["cfg-nome-marca", "cfg-assinatura", "cfg-cidade-padrao", "cfg-template-alerta"]) {
      document.getElementById(id).addEventListener("input", atualizarPreviasConfig);
    }

    function templatesDaFila(cfg) {
      if (Array.isArray(cfg.templatesFila)) return cfg.templatesFila;
      return [{ nome: "Site", texto: cfg.templateFila1 }, { nome: "Google Ads", texto: cfg.templateFila2 }]
        .filter(template => template.texto);
    }

    function adicionarTemplateFila({ nome = "", texto = "" } = {}) {
      const linha = document.createElement("fieldset");
      linha.className = "grid gap-2 p-2 border border-slate-700 rounded-xl";
      linha.innerHTML = '<label>Nome <input class="bg-slate-900 rounded p-2" maxlength="100"></label>' +
        '<label>Mensagem <textarea rows="3" class="block w-full bg-slate-900 rounded p-2"></textarea></label>' +
        '<div><strong>Prévia com dados de exemplo</strong><pre data-previa-fila class="whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-2 mt-1"></pre></div>' +
        '<button type="button" class="justify-self-start text-rose-300">Remover template</button>';
      linha.querySelector("input").value = nome;
      linha.querySelector("textarea").value = texto;
      linha.querySelector("textarea").oninput = atualizarPreviasConfig;
      linha.querySelector("button").onclick = () => linha.remove();
      document.getElementById("cfg-templates-fila").append(linha);
      atualizarPreviasConfig();
      return linha;
    }
    document.getElementById("cfg-adicionar-template").onclick = () => adicionarTemplateFila().querySelector("input").focus();

    function numeroWhatsAppBR(digitos) {
      if (/^55\d{10,11}$/.test(digitos)) return digitos;
      return /^\d{10,11}$/.test(digitos) ? "55" + digitos : "";
    }
    function escaparHtml(valor) {
      return String(valor ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
    }
    function enderecoWeb(valor) {
      try {
        const url = new URL(valor);
        return ["http:", "https:"].includes(url.protocol) ? url.href : "";
      } catch { return ""; }
    }
    function showToast(mensagem, tipo = "sucesso") {
      const container = document.getElementById("toast-container");
      const toast = document.createElement("div");
      const cores = {
        sucesso: "bg-slate-900 border-emerald-500/50 text-emerald-300",
        erro: "bg-slate-900 border-rose-500/50 text-rose-300",
        info: "bg-slate-900 border-sky-500/50 text-sky-300",
      };
      toast.className = `pointer-events-auto border ${cores[tipo] || cores.info} px-4 py-3 rounded-xl shadow-2xl text-xs font-semibold flex items-center justify-between gap-3 transition-all duration-300`;
      toast.innerHTML = `<span></span><button class="text-slate-500 hover:text-white">✕</button>`;
      toast.querySelector("span").textContent = mensagem;
      toast.querySelector("button").onclick = () => toast.remove();
      container.appendChild(toast);
      setTimeout(() => {
        toast.style.opacity = "0";
        setTimeout(() => toast.remove(), 300);
      }, 3800);
    }

    // Combobox Pesquisável de Nichos
    const inputNichoCombo = document.getElementById("input-nicho-combo");
    const dropdownNichos = document.getElementById("dropdown-nichos");

    function renderizarDropdownNichos(filtro = "") {
      const q = normalizarBusca(filtro);
      const cfg = obterConfig();
      const extras = (cfg.nichosExtras || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((nome) => ({ grupo: "Nichos Personalizados", nome, termo: nome }));
      const todosNichos = [...extras, ...NICHOS_GOOGLE];
      const filtrados = todosNichos.filter(
        (n) => normalizarBusca(n.nome).includes(q) || normalizarBusca(n.grupo).includes(q)
      );
      dropdownNichos.innerHTML = "";

      if (filtrados.length === 0) {
        dropdownNichos.innerHTML = `<div class="px-3.5 py-2.5 text-xs text-emerald-400">Buscar exatamente por: "<strong>${escaparHtml(filtro)}</strong>"</div>`;
      } else {
        let inicio = 0;
        function adicionarPagina() {
          const pagina = filtrados.slice(inicio,inicio + 80);
          inicio += pagina.length;
          pagina.forEach((item) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "w-full text-left px-3.5 py-2 text-xs hover:bg-slate-800 flex items-center justify-between transition";
          btn.innerHTML = `<span class="text-white font-medium">${escaparHtml(item.nome)}</span><span class="text-[10px] text-slate-400">${escaparHtml(item.grupo)}</span>`;
          btn.onclick = () => {
            inputNichoCombo.value = item.termo;
            dropdownNichos.classList.add("hidden");
          };
          dropdownNichos.appendChild(btn);
          });
          if (inicio < filtrados.length) {
            const mais = document.createElement("button");
            mais.type = "button";
            mais.className = "w-full p-2 text-emerald-400";
            mais.textContent = "Mostrar mais categorias (" + inicio + " de " + filtrados.length + ")";
            mais.onclick = e => { e.stopPropagation(); mais.remove(); adicionarPagina(); };
            dropdownNichos.appendChild(mais);
          }
        }
        adicionarPagina();
      }
      dropdownNichos.classList.remove("hidden");
    }

    inputNichoCombo.addEventListener("focus", () => renderizarDropdownNichos(inputNichoCombo.value));
    inputNichoCombo.addEventListener("input", () => renderizarDropdownNichos(inputNichoCombo.value));
    document.addEventListener("click", (e) => {
      if (!inputNichoCombo.contains(e.target) && !dropdownNichos.contains(e.target)) {
        dropdownNichos.classList.add("hidden");
      }
    });

    // Cidades Recentes
    function lerCidadesRecentes() {
      try {
        const cidades = JSON.parse(localStorage.getItem("dr_cidades_recentes") || "[]");
        return Array.isArray(cidades) ? cidades.filter(c => typeof c === "string") : [];
      } catch { return []; }
    }

    function salvarCidadeRecente(cidade) {
      const c = cidade.trim();
      if (!c) return;
      let lista = lerCidadesRecentes();
      lista = [c, ...lista.filter((item) => item.toLowerCase() !== c.toLowerCase())].slice(0, 5);
      localStorage.setItem("dr_cidades_recentes", JSON.stringify(lista));
      renderizarCidadesRecentes();
    }

    function renderizarCidadesRecentes() {
      const lista = lerCidadesRecentes();
      const bar = document.getElementById("cidades-recentes-bar");
      const box = document.getElementById("cidades-recentes-lista");
      if (lista.length === 0) {
        bar.classList.add("hidden");
        return;
      }
      bar.classList.remove("hidden");
      box.innerHTML = "";
      lista.forEach((cidade) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "px-2.5 py-0.5 rounded-full bg-slate-950 border border-slate-800 hover:border-emerald-500/50 text-slate-300 transition";
        btn.textContent = cidade;
        btn.onclick = () => {
          document.getElementById("input-cidade").value = cidade;
        };
        box.appendChild(btn);
      });
    }
    renderizarCidadesRecentes();

    function leadPossuiSite(lead) {
      return siteDoLead(lead).status === "com_site";
    }

    function rotuloSite(lead) {
      return STATUS_SITE[siteDoLead(lead).status];
    }

    function calcularScoreTI(lead) {
      return calcularScoreComercial(lead, obterConfig());
    }

    function hojeISO() {
      const d = new Date();
      const offset = d.getTimezoneOffset() * 60000;
      return new Date(d.getTime() - offset).toISOString().split("T")[0];
    }

    function isTarefaHojeOuAtrasada(lead) {
      if (!lead.dataRetorno || ["fechado", "perdido"].includes(lead.statusFunil)) return false;
      return lead.dataRetorno <= hojeISO();
    }

    function isPreventivaVencidaOuHoje(lead) {
      if ((lead.statusFunil || "") !== "fechado") return false;
      const prox = lead.inventarioTI?.proximaPreventiva;
      if (!prox) return false;
      return prox <= hojeISO();
    }

    function diasDesdeUltimoContato(lead) {
      if (!lead.ultimoContatoEm) return null;
      const ms = lead.ultimoContatoEm.toMillis ? lead.ultimoContatoEm.toMillis() : new Date(lead.ultimoContatoEm).getTime();
      if (!ms || Number.isNaN(ms)) return null;
      return Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24));
    }

    function formatarMoeda(valor) {
      return Number(valor || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
    }

    function formatarDataHoraAtual() {
      return new Date().toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    }

    function contarConcorrentesMesmoNicho(lead) {
      const cat = (lead.categoria || "").toLowerCase();
      if (!cat) return 0;
      let total = 0;
      leadsMap.forEach((l) => {
        if ((l.categoria || "").toLowerCase() === cat) total++;
      });
      return total;
    }

    function contarToquesWhatsApp(lead) {
      if (!Array.isArray(lead.historico)) return 0;
      return lead.historico.filter((h) => h.toLowerCase().includes("whatsapp")).length;
    }

    document.getElementById("btn-logout").onclick = () => signOut(auth);

    const menuLateral = document.getElementById("sidebar");
    const alternarMenu = document.getElementById("btn-toggle-sidebar");
    function recolherMenu(recolhido) {
      menuLateral.dataset.recolhido = String(recolhido);
      alternarMenu.setAttribute("aria-expanded", String(!recolhido));
      alternarMenu.setAttribute("aria-label", recolhido ? "Expandir menu" : "Recolher menu");
      alternarMenu.title = alternarMenu.getAttribute("aria-label");
    }
    const telaEstreita = window.matchMedia("(max-width: 760px)");
    recolherMenu(telaEstreita.matches);
    telaEstreita.addEventListener("change", event => recolherMenu(event.matches));
    alternarMenu.onclick = () => recolherMenu(menuLateral.dataset.recolhido !== "true");

    const titulosViews = {
      hoje: ["Hoje", "Rotina comercial e atendimento"],
      extrator: ["Extrator & Base de Leads", "Busca de empresas por nicho e cidade"],
      kanban: ["Funil Kanban", "Arraste os cards para avançar diagnósticos e contratos"],
      clientes: ["Carteira de clientes ativos", "Inventário de máquinas, preventivas e cross-sell digital"],
      diagnostico: ["Diagnóstico", "Falhas da IA e da integração WhatsApp"],
      metricas: ["Métricas por Nicho", "Conversão e faturamento por segmento"],
      config: ["Configurações & Tabela de Preços", "Personalize assinaturas, metas e valores padrão"],
    };

    let permiteSuperAdmin = false;
    function navegarPara(viewKey) {
      if (viewKey === "dashboard" || (viewKey === "superadmin" && !permiteSuperAdmin)) viewKey = "hoje";
      document.getElementById("top-contadores").classList.toggle("hidden", viewKey === "hoje");
      ["hoje", "dashboard", "extrator", "chat", "kanban", "clientes", "metricas", "diagnostico", "config", "superadmin"].forEach((k) => {
        document.getElementById(`view-${k}`).classList.toggle("hidden", k !== viewKey);
      });
      document.querySelectorAll(".nav-item").forEach((btn) => {
        if (btn.dataset.nav === "superadmin" && !permiteSuperAdmin) { btn.classList.add("hidden"); return; }
        const ativo = btn.dataset.nav === viewKey;
        if (ativo) btn.setAttribute("aria-current", "page");
        else btn.removeAttribute("aria-current");
        btn.className = ativo
          ? "nav-item w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold bg-emerald-500 text-slate-950 transition"
          : "nav-item w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800/60 transition";
      });
      if (viewKey === "kanban" || viewKey === "extrator") {
        const destino = viewKey === "kanban" ? "filtros-lead-kanban" : "filtros-lead-base";
        document.getElementById(destino).append(document.getElementById("filtros-lead"));
      }
      const [titulo, sub] = titulosViews[viewKey] || ["DR-CRM", ""];
      document.getElementById("page-title").textContent = titulo;
      document.getElementById("page-subtitle").textContent = sub;
      if (viewKey === "diagnostico") carregarDiagnostico();
      if (viewKey === "metricas") renderizarRelatorios();
      if (viewKey === "hoje" && workspaceId && conexoesHojeWorkspace !== workspaceId) verificarConexoesHoje();
    }

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.onclick = () => navegarPara(btn.dataset.nav);
    });

    function ativarSubAbaDrawer(target) {
      document.querySelectorAll(".mtab-btn").forEach((b) => {
        const ativo = b.dataset.mtab === target;
        b.className = ativo
          ? "mtab-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 text-slate-950"
          : "mtab-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white";
      });
      ["abordagem", "objecoes", "piloto", "inventario", "historico"].forEach((p) => {
        document.getElementById(`mpanel-${p}`).classList.toggle("hidden", p !== target);
      });
    }

    document.querySelectorAll(".mtab-btn").forEach((btn) => {
      btn.onclick = () => ativarSubAbaDrawer(btn.dataset.mtab);
    });

    onAuthStateChanged(auth, async (user) => {
      pararEscuta?.();
      currentUser = user;
      workspaceId = null;
      configDaSessao = {};
      podeConfigurar = false;
      permiteSuperAdmin = false;
      document.getElementById("login-view").classList.remove("hidden");
      chatAtivoLeadId = null;
      limparContextoInbox();
      errosSugestaoInbox.clear();
      errosEnvioInbox.clear();
      leadSelecionadoId = null;
      itensParaEnvio = [];
      filaCadencia = [];
      formularioManual.reset();
      idCadastroManual = null;
      avisoManual.textContent = "";
      document.getElementById("app-view").classList.add("hidden");
      for (const id of ["drawer-backdrop","manual-modal","cadencia-modal","inbox-chat-header","inbox-input-bar"])
        document.getElementById(id).classList.add("hidden");
      document.getElementById("revisao-fila").close();
      conexoesHojeWorkspace = null;
      atualizarStatusHoje("whatsapp", "A verificar");
      atualizarStatusHoje("ia", "A verificar");
      navegarPara("hoje");
      leadsMap.clear();
      selecionadosSet.clear();
      renderizarTudo();

      if (!user) {
        document.getElementById("login-view").classList.remove("hidden");
        document.getElementById("app-view").classList.add("hidden");
        return;
      }
      try {
        const abrirWorkspace = httpsCallable(functions, "obterWorkspaceComercial");
        let contexto;
        do {
          contexto = await abrirWorkspace({});
          if (currentUser !== user) return;
        } while (contexto.data.continuarMigracao);
        if (currentUser !== user) return;
        workspaceId = contexto.data.tenantId;
        configDaSessao = contexto.data.config || {};
        podeConfigurar = contexto.data.role === "admin";
        permiteSuperAdmin = contexto.data.superAdmin === true;
      } catch (err) {
        document.getElementById("login-status").textContent = "A conta entrou, mas a agência não abriu. "+err.message+" Recarregue a página para tentar novamente.";
        return;
      }
      document.getElementById("login-view").classList.add("hidden");
      document.getElementById("app-view").classList.remove("hidden");
      if (permiteSuperAdmin) {
        const btnSa = document.getElementById("nav-btn-superadmin");
        if (btnSa) btnSa.classList.remove("hidden");
        carregarTenantsSuperAdmin();
      }
      carregarFormConfig();
      escutarLeads(workspaceId);
      if (!document.getElementById("view-hoje").classList.contains("hidden")) verificarConexoesHoje();
    });

    let versaoBase = 0;
    let consultaBase = 0;
    function aplicarBase(registros) {
      const ordenados = registros.slice().sort((a,b) => (b.atualizadoEm?.seconds || 0) - (a.atualizadoEm?.seconds || 0));
      leadsMap.clear();
      for (const lead of ordenados) leadsMap.set(lead.id,lead);
      for (const id of selecionadosSet) if (!leadsMap.has(id)) selecionadosSet.delete(id);
      renderizarTudo();
    }

    async function relerBase(uid) {
      const sessao = currentUser;
      const leitura = ++consultaBase;
      const anterior = versaoBase;
      const {data} = await httpsCallable(functions,"listarLeadsTenant")({});
      if (uid !== workspaceId || currentUser !== sessao || leitura !== consultaBase || anterior !== versaoBase) return;
      if (data.tenantId !== uid || !Array.isArray(data.leads)) throw Error("Resposta da base de leads inválida.");
      for (const lead of data.leads) {
        for (const [campo,valor] of Object.entries(lead)) {
          if (Number.isInteger(valor?._seconds) && Number.isInteger(valor?._nanoseconds))
            lead[campo] = new Timestamp(valor._seconds,valor._nanoseconds);
        }
      }
      aplicarBase(data.leads);
    }

    function escutarLeads(uid) {
      const sessao = currentUser;
      function recuperar() {
        if (uid !== workspaceId || currentUser !== sessao) return;
        relerBase(uid).catch(err => {
          if (uid === workspaceId && currentUser === sessao) showToast("Falha ao ler a base salva: "+err.message,"erro");
        });
      }
      const q = collection(db,"tenants",uid,"leads");
      recuperar();
      pararEscuta = onSnapshot(q,{includeMetadataChanges:true},snap => {
        if (uid !== workspaceId || currentUser !== sessao) return;
        if (snap.metadata.fromCache && snap.empty) return;
        if (!snap.metadata.fromCache) versaoBase++;
        aplicarBase(snap.docs.map(d=>({...d.data(),id:d.id})));
      },recuperar);
    }

    const statusConexoesHoje = httpsCallable(functions, "statusConexoesHoje");
    let conexoesHojeWorkspace = null;
    const botaoConexoesHoje = document.getElementById("hoje-verificar-conexoes");
    const statusHoje = {
      conectado: ["Conectado", "ok"], desconectado: ["Desconectado", "atencao"],
      disponivel: ["Modelo disponível", "ok"], sem_modelo: ["Modelo indisponível", "atencao"],
      indisponivel: ["Sem comunicação", "atencao"], sem_config: ["Configuração pendente", "atencao"],
    };
    function atualizarStatusHoje(servico, texto, nivel = "") {
      const el = document.getElementById("hoje-status-" + servico);
      el.textContent = texto;
      el.dataset.nivel = nivel;
    }
    async function verificarConexoesHoje() {
      if (!workspaceId) return;
      const agencia = workspaceId, sessao = currentUser;
      conexoesHojeWorkspace = agencia;
      botaoConexoesHoje.disabled = true;
      for (const servico of ["whatsapp", "ia"]) atualizarStatusHoje(servico, "Verificando…");
      try {
        const { data } = await statusConexoesHoje({});
        if (agencia !== workspaceId || sessao !== currentUser) return;
        for (const servico of ["whatsapp", "ia"]) {
          atualizarStatusHoje(servico, ...(statusHoje[data[servico]] || statusHoje.indisponivel));
        }
      } catch {
        if (agencia === workspaceId && sessao === currentUser) {
          for (const servico of ["whatsapp", "ia"]) atualizarStatusHoje(servico, ...statusHoje.indisponivel);
        }
      } finally {
        if (agencia === workspaceId && sessao === currentUser) botaoConexoesHoje.disabled = false;
      }
    }
    botaoConexoesHoje.onclick = verificarConexoesHoje;
    document.getElementById("hoje-ver-retornos").onclick = () => {
      navegarPara("hoje");
      const detalhes = document.getElementById("relatorio-compromissos");
      detalhes.open = true;
      renderizarAgendaHoje();
      detalhes.scrollIntoView({ block: "start" });
    };
    document.getElementById("relatorio-compromissos").addEventListener("toggle", event => {
      if (event.currentTarget.open) renderizarAgendaHoje();
    });
    document.querySelectorAll("[data-hoje-ir]").forEach(botao => {
      botao.onclick = () => navegarPara(botao.dataset.hojeIr);
    });
    document.getElementById("btn-editar-meta").onclick = () => {
      navegarPara("config");
      document.querySelector('[data-cfgtab="marca"]').click();
      document.getElementById("cfg-meta").focus();
    };

    const listarDiagnostico = httpsCallable(functions, "listarDiagnostico");
    const atualizarDiagnostico = document.getElementById("diagnostico-atualizar");
    let buscaDiagnostico = 0;

    async function carregarDiagnostico() {
      if (!workspaceId) return;
      const sessao = currentUser, agencia = workspaceId, consulta = ++buscaDiagnostico;
      const mesmaConsulta = () => sessao === currentUser && agencia === workspaceId && consulta === buscaDiagnostico;
      const lista = document.getElementById("diagnostico-lista");
      const estado = document.getElementById("diagnostico-status");
      lista.replaceChildren();
      estado.textContent = "Buscando falhas…";
      atualizarDiagnostico.disabled = true;
      try {
        const { data } = await listarDiagnostico({});
        if (!mesmaConsulta()) return;
        estado.textContent = data.eventos.length ? `${data.eventos.length} falha(s) recente(s)` : "Nenhuma falha registrada.";
        for (const evento of data.eventos) {
          const linha = lista.insertRow();
          for (const valor of [new Date(evento.em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }), evento.origem, evento.mensagem]) {
            const celula = linha.insertCell();
            celula.className = "p-2 border-t border-slate-800";
            celula.textContent = valor;
          }
          const celula = linha.insertCell();
          celula.className = "p-2 border-t border-slate-800";
          const lead = leadsMap.get(evento.leadId);
          if (lead) {
            const botao = document.createElement("button");
            botao.type = "button";
            botao.className = "text-emerald-300 underline";
            botao.textContent = modeloLead(lead).nome;
            botao.onclick = () => abrirModal(lead.id);
            celula.append(botao);
          } else celula.textContent = evento.leadId ? "Lead indisponível" : "Sem lead associado";
        }
      } catch { if (mesmaConsulta()) estado.textContent = "Não foi possível consultar as falhas. Tente atualizar."; }
      finally { if (mesmaConsulta()) atualizarDiagnostico.disabled = false; }
    }
    atualizarDiagnostico.onclick = carregarDiagnostico;

    let loteEmAndamento = false;
    function etapaSelecionavel(etapa) {
      return Object.hasOwn(ETAPAS_LEAD, etapa || "novo");
    }

    function selecaoKanban() {
      return Array.from(selecionadosSet).filter(id => leadsMap.has(id) && etapaSelecionavel(leadsMap.get(id).statusFunil));
    }

    function marcarLead(id, marcado) {
      if (marcado) selecionadosSet.add(id);
      else selecionadosSet.delete(id);
      renderizarTudo();
    }

    async function aplicarLote(ids, executar, verbo, manterSelecao = false) {
      if (loteEmAndamento || filaOcupada || !workspaceId || !ids.length) return;
      const agencia = workspaceId;
      loteEmAndamento = true;
      atualizarBotaoLote();
      let concluidos = 0;
      try {
        for (const id of ids) {
          if (workspaceId !== agencia) break;
          try {
            await executar(doc(db, "tenants", agencia, "leads", id), id);
            if (!manterSelecao && workspaceId === agencia) selecionadosSet.delete(id);
            concluidos++;
          } catch { /* Os leads com falha continuam selecionados para revisão. */ }
        }
        if (workspaceId === agencia) await relerBase(agencia);
      } catch (err) {
        showToast("Falha ao atualizar a tela: " + err.message, "erro");
      } finally {
        loteEmAndamento = false;
        atualizarBotaoLote();
      }
      showToast(`${concluidos} de ${ids.length} leads ${verbo}.`, concluidos === ids.length ? "sucesso" : "info");
    }

    function excluirEmMassa(ids) {
      if (!ids.length || !window.confirm(`Excluir definitivamente ${ids.length} lead(s) selecionado(s)?`)) return;
      return aplicarLote(ids, deleteDoc, "excluídos");
    }
    document.getElementById("excluir-lote-base").onclick = () => excluirEmMassa(Array.from(selecionadosSet));
    document.getElementById("excluir-lote-kanban").onclick = () => excluirEmMassa(selecaoKanban());
    document.getElementById("fila-kanban").onclick = () => iniciarCadencia(selecaoKanban());
    document.querySelectorAll("[data-fechar-dialog]").forEach(botao => {
      botao.onclick = () => botao.closest("dialog").close();
    });

    function abrirRetorno(ids, lead = null) {
      if (!ids.length || loteEmAndamento || filaOcupada) return;
      const dialog = document.getElementById("acao-lote-dialog");
      const form = dialog.querySelector("form");
      const acao = document.getElementById("acao-lote-texto");
      const data = document.getElementById("acao-lote-retorno");
      const hora = document.getElementById("acao-lote-hora");
      const rapida = document.getElementById("acao-lote-rapida");
      const erro = document.getElementById("acao-lote-erro");
      form.reset();
      acao.value = lead?.acaoPlanejada || "";
      data.value = lead?.dataRetorno || "";
      hora.value = lead?.horaRetorno || "";
      erro.textContent = "";
      document.getElementById("acao-lote-titulo").textContent = lead
        ? "Próximo retorno · " + modeloLead(lead).nome : "Definir retorno para " + ids.length + " lead(s)";
      rapida.onchange = () => { if (rapida.value) acao.value = rapida.value; };
      form.onsubmit = event => {
        event.preventDefault();
        const acaoPlanejada = acao.value.trim();
        if (Boolean(data.value) !== Boolean(hora.value) || (!data.value && !acaoPlanejada)) {
          erro.textContent = "Informe data e hora juntas ou escolha uma próxima ação.";
          return;
        }
        const dados = {
          acaoPlanejada, dataRetorno: data.value, horaRetorno: hora.value, atualizadoEm: serverTimestamp(),
          historico: arrayUnion(`${formatarDataHoraAtual()} • Próximo retorno: ${[data.value, hora.value, acaoPlanejada].filter(Boolean).join(" · ")}`),
        };
        dialog.close();
        return aplicarLote(ids, ref => updateDoc(ref, dados), "com retorno atualizado", true);
      };
      dialog.showModal();
    }

    document.getElementById("acao-kanban").onclick = () => abrirRetorno(selecaoKanban());
    document.getElementById("retorno-lote-base").onclick = () => abrirRetorno(Array.from(selecionadosSet));

    function abrirMudancaEtapa(ids, destino = "", lead = null, editarContrato = false) {
      if (!ids.length || loteEmAndamento || filaOcupada) return;
      const dialog = document.getElementById("etapa-lead-dialog");
      const form = dialog.querySelector("form");
      const seletor = document.getElementById("etapa-lead-destino");
      const campoValor = document.getElementById("etapa-lead-valor");
      const campoMotivo = document.getElementById("etapa-lead-motivo");
      const erro = document.getElementById("etapa-lead-erro");
      const exigeValor = etapa => ["proposta", "fechado"].includes(etapa);
      form.reset();
      seletor.disabled = editarContrato;
      const areaContrato = document.getElementById("etapa-contrato");
      const camposContrato = {
        servico: document.getElementById("contrato-servico"), cobranca: document.getElementById("contrato-cobranca"),
        inicio: document.getElementById("contrato-inicio"), proximoAcompanhamento: document.getElementById("contrato-acompanhamento"),
      };
      if (lead) {
        const atual = contratoDoLead(lead);
        for (const [campo, input] of Object.entries(camposContrato)) input.value = atual[campo] || "";
      }
      seletor.replaceChildren(new Option("Escolher etapa", ""), ...Object.entries(ETAPAS_LEAD).map(([chave, nome]) => new Option(nome, chave)));
      seletor.value = destino;
      const valorAtual = lead ? modeloLead(lead).valorEstimado : 0;
      campoValor.value = valorAtual > 0 ? valorAtual : "";
      if (editarContrato) campoValor.value = contratoDoLead(lead).valor || "";
      erro.textContent = "";
      document.getElementById("etapa-lead-titulo").textContent = editarContrato ? "Editar contrato · " + modeloLead(lead).nome : lead
        ? "Alterar etapa · " + modeloLead(lead).nome : "Alterar etapa de " + ids.length + " lead(s)";
      function ajustarCampos() {
        const perda = seletor.value === "perdido";
        const fechar = seletor.value === "fechado";
        areaContrato.hidden = !fechar;
        for (const input of Object.values(camposContrato)) {
          input.disabled = !fechar;
          input.required = fechar;
        }
        campoValor.disabled = perda;
        document.getElementById("etapa-lead-valor-label").hidden = perda;
        document.getElementById("etapa-lead-valor-ajuda").hidden = perda || !exigeValor(seletor.value);
        document.getElementById("etapa-lead-motivo-label").textContent = perda ? "Motivo da perda (obrigatório)" : "Motivo da mudança (opcional)";
        campoMotivo.required = perda;
        erro.textContent = "";
      }
      seletor.onchange = ajustarCampos;
      ajustarCampos();
      form.onsubmit = event => {
        event.preventDefault();
        const etapa = seletor.value;
        const motivo = campoMotivo.value.trim();
        const valor = campoValor.disabled || !campoValor.value ? null : Number(campoValor.value);
        const aMover = ids.filter(id => leadsMap.has(id) && (editarContrato || modeloLead(leadsMap.get(id)).etapa !== etapa));
        if (!Object.hasOwn(ETAPAS_LEAD, etapa) || !aMover.length) {
          erro.textContent = "Escolha uma etapa diferente para pelo menos um lead.";
          return;
        }
        if (etapa === "perdido" && !motivo) {
          erro.textContent = "Registre o motivo da perda.";
          return;
        }
        if (exigeValor(etapa) && valor === null && aMover.some(id => modeloLead(leadsMap.get(id)).valorEstimado <= 0)) {
          erro.textContent = "Informe um valor positivo. Há leads sem valor registrado.";
          return;
        }
        const contratoInformado = Object.fromEntries(Object.entries(camposContrato).map(([chave, input]) => [chave, input.value]));
        if (etapa === "fechado") {
          try {
            for (const id of aMover) validarContrato({ ...contratoInformado, valor: valor ?? modeloLead(leadsMap.get(id)).valorEstimado });
          } catch (err) {
            erro.textContent = err.message;
            return;
          }
        }
        dialog.close();
        return aplicarLote(aMover, (ref) => runTransaction(db, async tx => {
          const snap = await tx.get(ref);
          const atual = snap.data();
          if (!atual) throw Error("Lead removido.");
          if (editarContrato && atual.statusFunil !== "fechado") throw Error("O lead saiu da carteira.");
          if (!editarContrato && modeloLead(atual).etapa === etapa) return;
          const contrato = etapa === "fechado"
            ? validarContrato({ ...contratoInformado, valor: valor ?? modeloLead(atual).valorEstimado }) : null;
          if (exigeValor(etapa) && !(valor ?? modeloLead(atual).valorEstimado)) throw Error("Lead sem valor.");
          tx.update(ref, {
            statusFunil: etapa, ...(!editarContrato ? registrarEtapaOferta(atual, etapa, contrato?.servico) : {}),
            ...(valor !== null ? { valorEstimado: valor } : {}),
            ...(contrato ? { contrato, valorEstimado: contrato.valor, tipoReceita: contrato.cobranca } : {}),
            ...(etapa === "perdido" ? { motivoPerda: motivo, perdidoEm: serverTimestamp(), iaAutoAtiva: false } : {}),
            atualizadoEm: serverTimestamp(),
            historico: arrayUnion(`${formatarDataHoraAtual()} • ${editarContrato ? "Contrato atualizado" : "Funil: " + ETAPAS_LEAD[modeloLead(atual).etapa] + " → " + ETAPAS_LEAD[etapa]}${contrato ? " · " + contrato.servico : ""}${motivo ? " · " + motivo : ""}`),
          });
        }), editarContrato ? "com contrato atualizado" : "movidos no funil", true).then(() => {
          if (lead && leadSelecionadoId === lead.id && leadsMap.has(lead.id)) {
            const atualizado = leadsMap.get(lead.id);
            exibirEtapaFicha(atualizado);
            const financeiroViaContrato = atualizado.statusFunil === "fechado" && Boolean(atualizado.contrato);
            const dadosCobranca = contratoDoLead(atualizado);
            if (financeiroViaContrato || valor !== null) document.getElementById("modal-valor").value = dadosCobranca.valor;
            document.getElementById("modal-valor").readOnly = financeiroViaContrato;
            document.getElementById("modal-tipo-receita").value = dadosCobranca.cobranca;
            document.getElementById("modal-tipo-receita").disabled = financeiroViaContrato;
            if (atualizado.statusFunil === "perdido") document.getElementById("modal-ia-auto").checked = false;
          }
        });
      };
      dialog.showModal();
    }

    function exibirEtapaFicha(lead) {
      const etapa = modeloLead(lead).etapa;
      document.getElementById("modal-etapa").textContent = ETAPAS_LEAD[etapa];
      document.getElementById("modal-motivo-perda").textContent = etapa === "perdido" ? lead.motivoPerda || "Motivo não registrado" : "";
    }

    document.getElementById("etapa-lote-base").onclick = () => abrirMudancaEtapa(Array.from(selecionadosSet));
    document.getElementById("etapa-lote-kanban").onclick = () => abrirMudancaEtapa(selecaoKanban());
    document.getElementById("modal-alterar-etapa").onclick = () => {
      const lead = leadsMap.get(leadSelecionadoId);
      if (lead) abrirMudancaEtapa([lead.id], "", lead);
    };

    function atualizarBotaoLote() {
      const btn = document.getElementById("btn-gerar-lote");
      const contador = document.getElementById("contador-selecionados");
      if (!contador) return;
      contador.textContent = selecionadosSet.size;
      document.getElementById("count-fila-pronta").textContent =
        selecionadosSet.size || document.getElementById("sidebar-fila-count").textContent;
      btn.disabled = selecionadosSet.size === 0;
      const visiveis = obterLeadsFiltrados();
      const totalVisivelMarcado = visiveis.filter(lead => selecionadosSet.has(lead.id)).length;
      const checkTodos = document.getElementById("check-todos");
      checkTodos.checked = visiveis.length > 0 && totalVisivelMarcado === visiveis.length;
      checkTodos.indeterminate = totalVisivelMarcado > 0 && totalVisivelMarcado < visiveis.length;
      const qtdKanban = selecaoKanban().length;
      document.getElementById("kanban-acoes-selecao").hidden = !qtdKanban;
      document.getElementById("kanban-selecionados").textContent = qtdKanban + " selecionados";
      for (const id of ["fila-kanban", "acao-kanban", "etapa-lote-kanban", "excluir-lote-kanban"]) {
        document.getElementById(id).disabled = loteEmAndamento || !qtdKanban;
      }
      document.getElementById("base-acoes-selecao").hidden = !selecionadosSet.size;
      document.getElementById("base-selecionados").textContent = selecionadosSet.size + " selecionados";
      btn.hidden = !selecionadosSet.size;
      document.getElementById("check-todos").disabled = !visiveis.length;
      document.getElementById("btn-rota-maps").hidden = !visiveis.length && !selecionadosSet.size;
      document.getElementById("btn-exportar-csv").hidden = !visiveis.length;
      document.getElementById("base-acoes-extras").hidden = !visiveis.length && !selecionadosSet.size;
      for (const id of ["excluir-lote-base", "etapa-lote-base", "retorno-lote-base"]) {
        document.getElementById(id).disabled = loteEmAndamento || !selecionadosSet.size;
      }
    }

    function atualizarSeletorBairros() {
      const selectBairro = document.getElementById("filtro-bairro");
      const valorAtual = selectBairro.value;
      const bairrosSet = new Set();
      leadsMap.forEach((l) => {
        if (l.bairro && l.bairro.trim() !== "") bairrosSet.add(l.bairro.trim());
      });
      selectBairro.innerHTML = `<option value="todos">Todos os bairros (Rota)</option>`;
      Array.from(bairrosSet)
        .sort()
        .forEach((b) => {
          const opt = document.createElement("option");
          opt.value = b;
          opt.textContent = `Bairro: ${b}`;
          selectBairro.appendChild(opt);
        });
      if (Array.from(bairrosSet).includes(valorAtual)) selectBairro.value = valorAtual;
    }

    function situacaoWhatsApp(lead) {
      return modeloLead(lead).whatsapp;
    }

    function rotuloTelefone(lead) {
      const whatsapp = situacaoWhatsApp(lead);
      if (whatsapp === "confirmado") return "WhatsApp confirmado";
      if (whatsapp === "sem-wa") return "Sem WhatsApp confirmado pela API";
      if (!modeloLead(lead).numero) return lead.telefone ? "Telefone incompleto" : "Telefone a confirmar";
      return ehCelularBrasil(lead.telefone) ? "Celular · WhatsApp a verificar" : "Fixo · WhatsApp a verificar";
    }

    const camposFiltroLead = {
      nicho: ["Nicho", lead => modeloLead(lead).nicho],
      cidade: ["Cidade", lead => modeloLead(lead).cidade || lead.endereco],
      acao: ["Próxima ação", lead => [lead.acaoPlanejada, lead.tarefaComercial].filter(Boolean).join(" ")],
      decisor: ["Decisor", lead => lead.decisor],
      servico: ["Serviço de interesse", lead => modeloLead(lead).servico],
      origem: ["Origem", lead => lead.origem],
      canal: ["Canal preferido", lead => lead.canalPreferido],
      responsavel: ["Responsável", lead => lead.oportunidade?.responsavel],
      nota: ["Score comercial mínimo", calcularScoreTI, "number"],
      whatsapp: ["WhatsApp", situacaoWhatsApp, { confirmado: "Confirmado", "sem-wa": "Sem WhatsApp confirmado pela API", desconhecido: "Ainda sem verificação" }],
      telefone: ["Telefone", lead => !String(lead.telefone || "").trim() ? "sem" :
        ehCelularBrasil(lead.telefone) ? "celular" :
        numeroWhatsAppBR(String(lead.telefone).replace(/\D/g, "")) ? "fixo" : "incompleto",
        { celular: "Celular", fixo: "Fixo", incompleto: "Incompleto", sem: "Sem telefone" }],
      site: ["Status do site", lead => siteDoLead(lead).status, STATUS_SITE],
    };
    const normalizarFiltro = valor => String(valor ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

    for (const [chave, [nome, , tipo]] of Object.entries(camposFiltroLead)) {
      const label = document.createElement("label");
      label.className = "grid gap-1";
      label.dataset.filtroLead = chave;
      label.textContent = nome;
      const campo = document.createElement(typeof tipo === "object" ? "select" : "input");
      campo.id = "lead-filtro-" + chave;
      campo.className = "rounded-lg bg-slate-950 border border-slate-800 p-2";
      if (typeof tipo === "object") {
        campo.add(new Option("Todos", ""));
        Object.entries(tipo).forEach(([valor, texto]) => campo.add(new Option(texto, valor)));
      } else {
        campo.type = tipo || "search";
        if (tipo === "number") campo.min = "0";
      }
      campo.addEventListener("input", renderizarTudo);
      label.append(campo);
      document.getElementById("filtros-lead-avancados").append(label);
    }

    const filtrosPadrao = {
      "filtro-texto": "", "filtro-etapa": "todos", "filtro-hoje": "",
      "filtro-bairro": "todos", "filtro-oferta": "todos", "filtro-ordenacao": "recentes",
    };

    function atualizarFiltrosDisponiveis() {
      const leads = Array.from(leadsMap.values());
      let ativos = 0;
      const extras = document.getElementById("filtros-lead-avancados");
      for (const label of extras.querySelectorAll("[data-filtro-lead]")) {
        const chave = label.dataset.filtroLead;
        const [, ler, tipo] = camposFiltroLead[chave];
        const campo = document.getElementById("lead-filtro-" + chave);
        if (campo.value) ativos++;
        label.hidden = !campo.value && !leads.some(lead => {
          const valor = ler(lead);
          return tipo === "number" ? Number.isFinite(valor) : Boolean(valor);
        });
      }
      const disponibilidade = {
        "filtro-bairro": leads.some(lead => lead.bairro?.trim()),
        "filtro-oferta": leads.some(lead => siteDoLead(lead).status !== "a_verificar"),
        "filtro-ordenacao": leads.length > 1 && leads.some(lead => calcularScoreTI(lead) !== null),
      };
      for (const [id, disponivel] of Object.entries(disponibilidade)) {
        const campo = document.getElementById(id);
        const ativo = campo.value !== filtrosPadrao[id];
        if (ativo) ativos++;
        campo.hidden = !ativo && !disponivel;
      }
      document.getElementById("contagem-filtros-ativos").textContent = ativos ? " (" + ativos + ")" : "";
      const filtrosPrincipaisAtivos = ["filtro-texto", "filtro-etapa", "filtro-hoje"]
        .some(id => document.getElementById(id).value !== filtrosPadrao[id]);
      document.getElementById("limpar-filtros-lead").hidden = !ativos && !filtrosPrincipaisAtivos;
      document.getElementById("mais-filtros-lead").hidden = !ativos && !filtrosPrincipaisAtivos &&
        Array.from(extras.children).every(campo => campo.hidden);
    }

    document.getElementById("limpar-filtros-lead").onclick = () => {
      for (const [id, valor] of Object.entries(filtrosPadrao)) document.getElementById(id).value = valor;
      for (const chave of Object.keys(camposFiltroLead)) document.getElementById("lead-filtro-" + chave).value = "";
      renderizarTudo();
      document.getElementById("filtro-texto").focus();
    };

    function obterLeadsFiltrados() {
      const termo = normalizarFiltro(document.getElementById("filtro-texto").value);
      const bairro = document.getElementById("filtro-bairro").value;
      const oferta = document.getElementById("filtro-oferta").value;
      const etapa = document.getElementById("filtro-etapa").value;
      const ordenacao = document.getElementById("filtro-ordenacao").value;
      const retorno = document.getElementById("filtro-hoje").value;

      const filtros = Object.entries(camposFiltroLead).map(([chave, [, ler, tipo]]) =>
        ({ ler, tipo, valor: normalizarFiltro(document.getElementById("lead-filtro-" + chave).value) })
      ).filter(filtro => filtro.valor !== "");
      const lista = Array.from(leadsMap.values()).filter((lead) => {
        if (!filtros.every(({ ler, tipo, valor }) => {
          const dado = ler(lead);
          if (tipo === "number") return dado !== null && Number(dado) >= Number(valor);
          if (typeof tipo === "object") return dado === valor;
          return normalizarFiltro(dado).includes(valor);
        })) return false;
        const possuiSite = leadPossuiSite(lead);
        if (oferta === "site" && siteDoLead(lead).status !== "sem_site") return false;
        if (oferta === "ads" && !possuiSite) return false;

        if (bairro !== "todos" && (lead.bairro || "").trim() !== bairro) return false;

        const st = lead.statusFunil || "novo";
        if (etapa !== "todos" && st !== etapa) return false;
        if(retorno==="hoje" && lead.dataRetorno!==hojeISO())return false;
        if(retorno==="vencido" && !(lead.dataRetorno && lead.dataRetorno<hojeISO()))return false;
        if(retorno==="sem" && (lead.acaoPlanejada || lead.tarefaComercial))return false;

        if (termo) {
          const tagsStr = Array.isArray(lead.tags) ? lead.tags.join(" ") : "";
          const ficha = modeloLead(lead);
          const alvo = normalizarFiltro([ficha.nome, lead.endereco, ficha.telefone, ficha.nicho, ficha.cidade, ficha.servico, lead.decisor, tagsStr].join(" "));
          if (!alvo.includes(termo)) return false;
        }
        return true;
      });

      if (ordenacao === "score") {
        lista.sort((a, b) => (calcularScoreTI(b) ?? -1) - (calcularScoreTI(a) ?? -1));
      }
      return lista;
    }

    ["filtro-texto", "filtro-bairro", "filtro-oferta", "filtro-etapa", "filtro-ordenacao", "filtro-hoje"].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderizarTudo);
      document.getElementById(id).addEventListener("change", renderizarTudo);
    });

    document.getElementById("check-todos").onchange = (e) => {
      const filtrados = obterLeadsFiltrados();
      if (e.target.checked) filtrados.forEach((l) => selecionadosSet.add(l.id));
      else filtrados.forEach((l) => selecionadosSet.delete(l.id));
      atualizarBotaoLote();
      renderizarTudo();
    };

    const camposOportunidade = ["responsavel","etapa","necessidade","oferta","passo","comQuem","quando","implantacao","mensalidade","minutos","encerramento"];
    const percursos = { Sites:["Preparar prévia","Avaliar prévia","Apresentar proposta"], Ads:["Definir serviço prioritário","Apresentar exemplo de anúncio","Separar gestão e verba de mídia"], TI:["Identificar equipamento","Agendar avaliação","Entregar diagnóstico","Orçar suporte mensal ou avulso"] };
    function sugerirPassos() {
      const oferta = document.getElementById("op-oferta").value;
      const passos = /site|piloto/i.test(oferta) ? percursos.Sites : /ads|tráfego/i.test(oferta) ? percursos.Ads : /\bti\b|suporte/i.test(oferta) ? percursos.TI : [];
      document.getElementById("op-sugestoes").replaceChildren(...passos.map(p => new Option(p,p)));
    }
    function oportunidadesDaEmpresa(lead) {
      return { principal: lead.oportunidade || {}, ...lead.outrasOportunidades };
    }
    let chaveOportunidade = "principal";
    function preencherOportunidade(lead, chave = chaveOportunidade) {
      chaveOportunidade = chave;
      const opcoes = oportunidadesDaEmpresa(lead);
      const o = opcoes[chave] || {};
      revisaoFicha = o.revisao || 0;
      const seletor = document.getElementById("op-selecao");
      seletor.replaceChildren(...Object.entries(opcoes).map(([k,v]) => new Option(v.oferta || "Oportunidade principal",k)));
      if (!opcoes[chave]) seletor.add(new Option("Nova oportunidade",chave));
      seletor.value = chave;
      const historico = document.getElementById("op-historico");
      historico.replaceChildren(...(o.historico || []).slice().reverse().map(texto => {
        const item = document.createElement("li"); item.textContent = texto; return item;
      }));

      for (const campo of camposOportunidade) {
        const input = document.getElementById("op-"+campo);
        let valor = o[campo] ?? "";
        if (campo === "etapa" && !valor) valor = o.encerramento ? "perdido" : chave === "principal" ? lead.statusFunil || "novo" : "novo";
        if (campo === "responsavel" && !valor) valor = currentUser?.displayName || currentUser?.email || "";
        if (campo === "oferta" && !valor && chave === "principal") valor = lead.ultimaAbordagem?.oferta || lead.ofertaSugerida || "";
        if (campo === "quando" && valor) {
          const data = new Date(valor);
          valor = new Date(data.getTime()-data.getTimezoneOffset()*60000).toISOString().slice(0,16);
        }
        input.value = valor;
      }
      document.getElementById("op-origem").textContent = "Oferta inicial: " + (o.origem || lead.ofertaInicial || lead.ultimaAbordagem?.oferta || "Sem registro");
      document.getElementById("op-concluir").disabled = !o.quando;
      sugerirPassos();
    }
    document.getElementById("op-selecao").onchange = e => preencherOportunidade(leadsMap.get(leadSelecionadoId), e.target.value);
    document.getElementById("op-nova").onclick = () => {
      preencherOportunidade(leadsMap.get(leadSelecionadoId),crypto.randomUUID());
      document.getElementById("op-oferta").focus();
    };
    document.getElementById("op-oferta").oninput = sugerirPassos;
    async function salvarOportunidade(concluir) {
      const id = leadSelecionadoId;
      const lead = leadsMap.get(id);
      if (!lead) return;
      const versaoEsperada = revisaoFicha, chave = chaveOportunidade;
      const dados = {};
      for (const campo of camposOportunidade) {
        const input = document.getElementById("op-"+campo);
        if (!input.reportValidity()) return;
        const valor = input.value.trim();
        dados[campo] = campo === "quando" ? (valor ? new Date(valor).getTime() : null) :
          input.type === "number" ? (valor ? Number(valor) : null) : valor;
      }
      if (!dados.oferta.trim()) return showToast("Informe o serviço desta oportunidade.","erro");
      if (dados.etapa === "perdido" && !dados.encerramento) return showToast("Informe o motivo da perda.","erro");
      const adiado = dados.etapa==="adiado";
      if(adiado && (!dados.encerramento || !dados.quando)) return showToast("Informe o motivo e a data para retomar.","erro");
      if(adiado){dados.passo ||= "Retomar "+dados.oferta;dados.comQuem ||= lead.decisor || lead.nome;}
      if (dados.encerramento && !adiado) dados.etapa = "perdido";
      if ((concluir || dados.encerramento) && !adiado) Object.assign(dados,{quando:null,passo:"",comQuem:""});
      if ((dados.passo || dados.quando || dados.comQuem) && !(dados.passo && dados.quando && dados.comQuem))
        return showToast("Preencha o próximo passo, a pessoa e a data do combinado.","erro");
      const ref = doc(db,"tenants",workspaceId,"leads",id);
      try {
        const resultado = await runTransaction(db,async tx => {
          const snap = await tx.get(ref);
          if (!snap.exists()) throw Error("Lead removido.");
          const atual = snap.data(), anterior = oportunidadesDaEmpresa(atual)[chave] || {};
          if ((anterior.revisao || 0) !== versaoEsperada) throw Error("A oportunidade mudou. Reabra a ficha para revisar.");
          const o = {...dados, propostaAposCompromisso: Boolean(anterior.propostaAposCompromisso || (anterior.teveCompromisso && dados.etapa === "proposta")), origem: anterior.origem || (chave === "principal" && atual.ofertaInicial) || dados.oferta,
            revisao:(anterior.revisao || 0)+1, teveCompromisso:Boolean(anterior.teveCompromisso || dados.quando),
            interesse:Boolean(anterior.interesse || dados.necessidade || dados.quando)};
          const registro = adiado ? "Adiada: "+dados.encerramento : concluir ? "Compromisso concluído: "+anterior.passo : dados.encerramento ? "Oportunidade encerrada: "+dados.encerramento : "Oportunidade atualizada";
          const entrada = new Date().toLocaleString("pt-BR") + " • " + registro + " • " + dados.etapa + " • " + dados.responsavel + (dados.passo ? " • " + dados.passo : "");
          o.historico = [...(anterior.historico || []),entrada];
          const campo = chave === "principal" ? "oportunidade" : "outrasOportunidades."+chave;
          const retorno=adiado ? {dataRetorno:document.getElementById("op-quando").value.slice(0,10),horaRetorno:document.getElementById("op-quando").value.slice(11,16),acaoPlanejada:dados.passo} : {};
          tx.update(ref,{[campo]:o,...retorno, atualizadoEm:serverTimestamp(), historico:arrayUnion(o.oferta+" • "+entrada)});
          return chave === "principal" ? {...atual,oportunidade:o} :
            {...atual,outrasOportunidades:{...atual.outrasOportunidades,[chave]:o}};
        });
        if (leadSelecionadoId === id && chaveOportunidade === chave) preencherOportunidade({...resultado,id},chave);
        showToast("Oportunidade salva.");
      } catch(err) { showToast(err.message,"erro"); }
    }
    let revisaoFicha = 0;
    document.getElementById("op-salvar").onclick = () => salvarOportunidade(false);
    document.getElementById("op-concluir").onclick = () => salvarOportunidade(true);
    function renderizarPainelHoje({ counts, valorPipeline, valorFechado, valorMRR, meta }) {
      const resumo = resumirHoje(leadsMap.values());
      const alvo = Number(meta) > 0 && Number.isFinite(Number(meta)) ? Number(meta) : 0;
      const percentual = alvo ? Math.round(100 * resumo.fechadoMes / alvo) : 0;
      const campos = {
        novos: counts.novo, humanos: resumo.aguardando, retornos: resumo.retornos,
        "retornos-vencidos": resumo.vencidos ? resumo.vencidos + " leads com retorno vencido" : "",
        pipeline: formatarMoeda(valorPipeline),
        "fechado-mrr": formatarMoeda(valorFechado) + " fechados · " + formatarMoeda(valorMRR) + "/mês",
        enviados: resumo.enviados, respostas: resumo.recebidos, automaticos: resumo.automaticos,
        "meta-percentual": alvo ? percentual + "%" : "Meta a definir",
        "meta-valores": alvo ? formatarMoeda(resumo.fechadoMes) + " de " + formatarMoeda(alvo) : formatarMoeda(resumo.fechadoMes) + " no mês",
        "meta-legado": resumo.semDataFechamento ? resumo.semDataFechamento + " fechados sem data, fora da meta mensal" : "",
      };
      for (const [chave, valor] of Object.entries(campos)) {
        document.getElementById("hoje-" + chave).textContent = valor;
      }
      document.getElementById("hoje-meta-barra").value = Math.min(100, percentual);
      const funil = document.getElementById("hoje-funil");
      funil.innerHTML = Object.entries(ETAPAS_LEAD).map(([chave, nome]) =>
        `<div><dt>${escaparHtml(nome)}</dt><dd>${counts[chave]}</dd></div>`
      ).join("");

      const lista = document.getElementById("hoje-criticos");
      lista.replaceChildren();
      for (const lead of resumo.criticos) {
        const item = document.createElement("li");
        item.innerHTML = `<div><strong>${escaparHtml(lead.nome)}</strong><small>${escaparHtml(lead.razao)}</small></div><button type="button">Abrir chat</button>`;
        const botao = item.querySelector("button");
        botao.setAttribute("aria-label", "Abrir chat de " + lead.nome);
        botao.onclick = () => {
          navegarPara("chat");
          window.selecionarChatInbox(lead.id);
        };
        lista.append(item);
      }
      if (!resumo.criticos.length) {
        const vazio = document.createElement("li");
        vazio.textContent = "Nenhum atendimento prioritário.";
        lista.append(vazio);
      }
    }

    function renderizarAgendaHoje() {
      const agora = Date.now(), fim = new Date(agora);
      fim.setHours(23,59,59,999);
      const lista = document.getElementById("hoje-lista");
      lista.replaceChildren();
      const todos = [...leadsMap.values()].filter(lead => !lead.naoContatar && lead.statusFunil !== "perdido")
        .flatMap(l => Object.entries(oportunidadesDaEmpresa(l)).map(([chave, oportunidade]) => ({ ...l, chave, oportunidade })));
      for (const l of todos.filter(l => l.oportunidade?.quando && l.oportunidade.quando <= fim && !["fechado", "perdido"].includes(l.oportunidade.etapa) && (!l.oportunidade.encerramento || l.oportunidade.etapa==="adiado") && !l.naoContatar).sort((a,b)=>a.oportunidade.quando-b.oportunidade.quando)) {
        const o = l.oportunidade, btn = document.createElement("button");
        btn.className = "block text-left w-full bg-slate-900 p-3 rounded";
        btn.textContent = [o.quando < agora ? "Vencido" : "Hoje", new Date(o.quando).toLocaleString("pt-BR"),l.nome,o.oferta || "Serviço a definir",o.passo,o.comQuem,o.responsavel].join(" • ");
        btn.onclick = () => { abrirModal(l.id); preencherOportunidade(leadsMap.get(l.id),l.chave); };
        lista.append(btn);
      }
      for (const lead of leadsMap.values()) {
        const retorno = modeloLead(lead).retorno;
        if (!retorno || retorno.data > hojeISO() || lead.naoContatar || ["fechado", "perdido"].includes(lead.statusFunil)) continue;
        const repetido = todos.some(item => item.id === lead.id &&
          item.oportunidade?.quando && !item.oportunidade.encerramento &&
          new Date(item.oportunidade.quando).toLocaleDateString("pt-BR") === retorno.data.split("-").reverse().join("/"));
        if (repetido) continue;
        const botao = document.createElement("button");
        botao.className = "block text-left w-full bg-slate-900 p-3 rounded";
        botao.textContent = [modeloLead(lead).nome, formatarRetornoLead(lead), lead.acaoPlanejada || "Próxima ação a definir"].join(" · ");
        botao.onclick = () => abrirModal(lead.id);
        lista.append(botao);
      }
      if (!lista.childElementCount) lista.textContent = "Nenhum compromisso vencido ou previsto para hoje.";
    }
    function renderizarRelatorios() {
      const { total, nichos, aberturas, servicos } = consolidarRelatorios(leadsMap.values());
      const dinheiro = centavos => formatarMoeda(centavos / 100);
      const inteiro = n => n.toLocaleString("pt-BR");
      const taxa = (n, d) => d ? (n / d).toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 }) : "—";
      const taxaComTotal = (n, d) => inteiro(n) + " (" + taxa(n, d) + ")";
      const resumo = document.getElementById("resumo-relatorios");
      resumo.replaceChildren(...[
        ["Leads na base", inteiro(total.leads)],
        ["Receita fechada", dinheiro(total.receitaCentavos)],
        ["MRR ativo", dinheiro(total.mrrCentavos) + "/mês"],
        ["Cobrança única", dinheiro(total.pontualCentavos)],
      ].map(([label, valor]) => {
        const bloco = document.createElement("div");
        bloco.className = "dr-painel";
        const titulo = document.createElement("dt");
        titulo.textContent = label;
        const dado = document.createElement("dd");
        dado.className = "m-0 text-lg font-semibold";
        dado.textContent = valor;
        bloco.append(titulo, dado);
        return bloco;
      }));

      function preencher(id, linhas, colunas, vazio) {
        const corpo = document.getElementById(id);
        corpo.replaceChildren();
        if (!linhas.length) {
          const celula = corpo.insertRow().insertCell();
          celula.colSpan = colunas;
          celula.className = "p-3 text-slate-400";
          celula.textContent = vazio;
          return;
        }
        for (const valores of linhas) {
          const linha = corpo.insertRow();
          for (const valor of valores) {
            const celula = linha.insertCell();
            celula.className = "p-2";
            celula.textContent = typeof valor === "number" ? inteiro(valor) : valor;
          }
        }
      }
      preencher("tabela-metricas-nicho", nichos.map(n => [
        n.nome, n.leads, n.abordados, n.emAndamento, n.fechados, taxa(n.fechadosEntreAbordados, n.abordados),
        dinheiro(n.receitaCentavos), dinheiro(n.mrrCentavos),
      ]), 8, "Nenhum lead cadastrado.");
      preencher("metricas-abertura", aberturas.map(a => [
        a.nicho, a.nome, a.abordados, ...[a.humanas, a.automaticas, a.pilotos, a.fechados].map(n => taxaComTotal(n, a.abordados)),
      ]), 7, "Nenhuma primeira abordagem rastreada.");
      preencher("resultado-ofertas", servicos.map(s => [
        s.nome, s.abordados, s.respostas, s.autorizacoes, s.entregas, s.propostas, s.fechados,
        taxa(s.fechadosEntreAbordados, s.abordados), dinheiro(s.receitaCentavos), dinheiro(s.mrrCentavos),
      ]), 10, "Nenhum evento comercial ou contrato registrado.");
    }

    function registrarEtapaOferta(lead, status, servicoContratado) {
      const oferta = servicoContratado || lead?.oportunidade?.oferta || lead?.ultimaAbordagem?.oferta || lead?.ofertaSugerida || "Sem oferta registrada";
      if (status === "proposta") return { ...(lead?.oportunidade?.teveCompromisso && lead.statusFunil !== "proposta" ? {propostaAposCompromisso:true} : {}), propostaRegistradaOferta: oferta, ofertasPropostas:arrayUnion(oferta) };
      if (status === "fechado") return { vendaRegistradaOferta: oferta, ofertasVendidas:arrayUnion(oferta),
        ...(lead?.statusFunil !== "fechado" && !lead?.fechadoEm ? { fechadoEm: serverTimestamp() } : {}) };
      return {};
    }
    let duplicados = new Map();
    function assinaturaDuplicados(id){return JSON.stringify([...(duplicados.get(id)||[])].sort())}
    function pendenteDuplicado(l){return duplicados.has(l.id)&&l.revisaoDuplicados!==assinaturaDuplicados(l.id)}
    function renderizarPilotos(){
      const lista=document.getElementById("pilotos-lista"), filtro=document.getElementById("pilotos-filtro").value;
      lista.replaceChildren();
      for(const l of leadsMap.values()){
        const fase=faseAtual(l);
        if(!fase || (filtro==="entregar" && !["Briefing recebido","Em produção","Ajustes solicitados"].includes(fase)) || (filtro==="retorno" && fase!=="Prévia enviada"))continue;
        const card=document.createElement("article"),link=enderecoWeb(l.pilotoPublicadoUrl);
        card.className="bg-slate-950 rounded-xl p-3 text-xs";
        card.innerHTML=`<strong>${escaparHtml(modeloLead(l).nome)}</strong><p>${escaparHtml(fase)}</p><p>${escaparHtml(l.acaoPlanejada||l.tarefaComercial||"Ação a definir")} · ${escaparHtml(formatarRetornoLead(l))}</p>${link?`<a class="text-emerald-300" target="_blank" rel="noopener" href="${escaparHtml(link)}">Abrir prévia ↗</a>`:""} <button>Abrir ficha</button>`;
        card.querySelector("button").onclick=()=>abrirModal(l.id);lista.append(card);
      }
      if(!lista.childElementCount)lista.textContent="Nenhum piloto neste filtro.";
    }
    document.getElementById("pilotos-filtro").onchange=renderizarPilotos;
    function renderizarTudo() {
      renderizarPilotos();
      duplicados=indiceDuplicados(leadsMap.values());
      if (!document.getElementById("view-metricas").classList.contains("hidden")) renderizarRelatorios();
      if (document.getElementById("relatorio-compromissos").open) renderizarAgendaHoje();
      atualizarSeletorBairros();
      atualizarFiltrosDisponiveis();
      const tbody = document.getElementById("tabela-leads");
      tbody.innerHTML = "";

      const etapas = Object.keys(ETAPAS_LEAD);
      const cols = Object.fromEntries(etapas.map(etapa => [etapa, document.getElementById("col-" + etapa)]));
      Object.values(cols).forEach(el => el.replaceChildren());
      const filtrados = obterLeadsFiltrados();
      const idsVisiveis = new Set(filtrados.map(lead => lead.id));
      const cardsKanban = new Map();
      const countsKanban = Object.fromEntries(etapas.map(etapa => [etapa, 0]));
      const counts = { ...countsKanban };
      let valorPipeline = 0;
      let valorFechado = 0;
      let valorMRR = 0;
      let valorPontual = 0;
      let tarefasHojeCount = 0;
      let preventivasCount = 0;
      let filaProntaCount = 0;

      const clientesAtivosLista = [];

      leadsMap.forEach((lead) => {
        const st = modeloLead(lead).etapa;
        counts[st]++;
        const val = modeloLead(lead).valorEstimado;
        if (st === "negociacao" || st === "proposta") valorPipeline += val;
        if (st === "fechado") {
          const contrato = contratoDoLead(lead);
          valorFechado += contrato.valor;
          clientesAtivosLista.push(lead);
          if (contrato.cobranca === "recorrente") valorMRR += contrato.valor;
          else valorPontual += contrato.valor;
        }

        const tarefaHoje = isTarefaHojeOuAtrasada(lead);
        const prevVencida = isPreventivaVencidaOuHoje(lead);
        if (tarefaHoje) tarefasHojeCount++;
        if (prevVencida) preventivasCount++;

        if (st === "novo" && lead.mensagemIA && lead.mensagemIA.trim() !== "") filaProntaCount++;

        if (!idsVisiveis.has(lead.id)) return;
        countsKanban[st]++;
        const ficha = modeloLead(lead);
        const tag = ficha.servico || (ficha.site.status !== "a_verificar" ? rotuloSite(lead) : "");
        const retorno = textoRetorno(lead);
        const telefone = ficha.precisaEnriquecimento && ficha.nome === "Contato " + ficha.telefone ? "" : ficha.telefone;
        const card = document.createElement("article");
        card.draggable = true;
        card.className = "dr-kanban-card";
        card.innerHTML = `
          <div class="dr-card-dados"><button type="button" class="dr-card-nome abrir-card">${escaparHtml(ficha.nome)}</button></div>
          ${telefone || ficha.valorEstimado ? `<div class="dr-card-dados"><small>${escaparHtml(telefone)}</small>${ficha.valorEstimado ? `<span>${escaparHtml(formatarMoeda(ficha.valorEstimado))}</span>` : ""}</div>` : ""}
          ${tag ? `<div><span class="dr-card-tag">${escaparHtml(tag)}</span></div>` : ""}
          ${retorno !== "A definir" ? `<small>Retorno: ${escaparHtml(retorno)}</small>` : ""}
          <div class="dr-card-dados"><button type="button" class="dr-funil-acao mover-card">Mover</button></div>
        `;
        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = selecionadosSet.has(lead.id);
        check.setAttribute("aria-label", "Selecionar " + ficha.nome);
        check.onchange = () => marcarLead(lead.id, check.checked);
        card.firstElementChild.append(check);
        card.querySelector(".abrir-card").onclick = () => abrirModal(lead.id);
        card.querySelector(".mover-card").onclick = () => abrirMudancaEtapa([lead.id], "", lead);
        card.ondragstart = event => {
          draggedLeadId = lead.id;
          event.dataTransfer.setData("text/plain", lead.id);
          event.dataTransfer.effectAllowed = "move";
        };
        card.ondragend = () => { draggedLeadId = null; };
        cardsKanban.set(lead.id, { etapa: st, card });
      });
      for (const lead of filtrados) {
        const { etapa, card } = cardsKanban.get(lead.id);
        cols[etapa].append(card);
      }

      // Renderiza Carteira de clientes ativos
      const gridAtivos = document.getElementById("grid-clientes-ativos");
      gridAtivos.innerHTML = "";
      document.getElementById("ativos-pontual-total").textContent = formatarMoeda(valorPontual);
      document.getElementById("ativos-mrr-total").textContent = `${formatarMoeda(valorMRR)}/mês`;
      if (clientesAtivosLista.length === 0) {
        gridAtivos.innerHTML = `<div class="col-span-full bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-400">Nenhum cliente fechado ainda. Mova um lead para a coluna <strong>Fechado</strong> para gerenciar o inventário técnico e preventivas aqui.</div>`;
      } else {
        clientesAtivosLista.forEach((c) => {
          const contrato = contratoDoLead(c);
          const exibirData = data => data ? data.split("-").reverse().join("/") : "A definir";
          const inv = c.inventarioTI || {};
          const prevVencida = isPreventivaVencidaOuHoje(c);
          const possuiSite = leadPossuiSite(c);
          const cardAtivo = document.createElement("div");
          cardAtivo.className = `bg-slate-900 border ${prevVencida ? "border-cyan-500/60" : "border-slate-800"} rounded-2xl p-5 space-y-3 flex flex-col justify-between`;
          cardAtivo.innerHTML = `
            <div class="space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <span class="text-[10px] uppercase tracking-wider text-emerald-400 font-bold">${escaparHtml(contrato.servico || "Serviço a confirmar")}</span>
                  <h4 class="text-base font-bold text-white leading-snug">${escaparHtml(modeloLead(c).nome)}</h4>
                </div>
                <span class="text-xs font-bold text-cyan-300">${escaparHtml(formatarMoeda(contrato.valor))}${contrato.cobranca === "recorrente" ? "/mês" : ""}</span>
              </div>
              <div class="text-xs text-slate-400">${c.decisor ? `👤 ${escaparHtml(c.decisor)} • ` : ""}${escaparHtml(c.telefone)}</div>

              <div class="bg-slate-950 border border-slate-800 rounded-xl p-3 text-[11px] space-y-1 text-slate-300">
                <div><span class="text-slate-500">Cobrança</span> · ${contrato.cobranca === "recorrente" ? "Mensal recorrente" : "Única"}</div>
                <div><span class="text-slate-500">Início</span> · ${escaparHtml(exibirData(contrato.inicio))}</div>
                <div><span class="text-slate-500">Acompanhamento / renovação</span> · ${escaparHtml(exibirData(contrato.proximoAcompanhamento))}</div>
                <div><span class="text-slate-500">Equipamentos:</span> ${escaparHtml(inv.pcs || "Não cadastrado")}</div>
                <div><span class="text-slate-500">Rede/Wi-Fi:</span> ${escaparHtml(inv.rede || "Não cadastrado")}</div>
                <div><span class="text-slate-500">Próxima Preventiva:</span> <strong class="${prevVencida ? "text-rose-400" : "text-cyan-300"}">${escaparHtml(inv.proximaPreventiva || "Agendar")}</strong></div>
              </div>
            </div>

            <div class="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
              <button type="button" class="dr-funil-acao btn-ativo-contrato">Editar contrato</button>
              <button class="btn-ativo-pix flex-1 py-2 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition">
                💸 Cobrar Pix
              </button>
              <button class="btn-ativo-relatorio flex-1 py-2 px-3 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-xs font-semibold transition">
                📊 Relatório
              </button>
              <button class="btn-ativo-cross flex-1 py-2 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-semibold transition">
                🚀 ${possuiSite ? "Ofertar Ads" : "Ofertar Site"}
              </button>
            </div>
          `;
          cardAtivo.querySelector(".btn-ativo-contrato").onclick = () => abrirMudancaEtapa([c.id], "fechado", c, true);
          cardAtivo.querySelector(".btn-ativo-pix").onclick = async () => {
            if (c.naoContatar) return showToast("Contato bloqueado.", "info");
      const cfgAtual = obterConfig();
            const msgPix = `Olá${c.decisor ? ` ${c.decisor}` : ""}! Tudo bem? Aqui é ${cfgAtual.assinatura || "Felipe da DR Sistemas"}. Passando para enviar o lembrete da mensalidade/projeto referente a *${c.nome}* no valor de *${formatarMoeda(contrato.valor)}*.${cfgAtual.pix ? `\n\nChave Pix: *${cfgAtual.pix}*` : ""}\n\nQualquer dúvida fico à disposição!`;
            if (cfgAtual.evolutionUrl && cfgAtual.evolutionApiKey) {
              try {
                await enviarWhatsappEvolution({ leadId: c.id, mensagem: msgPix, ativarIaAuto: false });
                showToast(`Lembrete Pix enviado via API para ${c.nome}!`);
                return;
              } catch (e) {
                return showToast(e.message, "erro");
              }
            }
            const dig = (c.telefone || "").replace(/\D/g, "");
            const wa = numeroWhatsAppBR(dig);
          if (!wa) return showToast("Confira o telefone e o DDD do lead.","erro");
            window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msgPix)}`, "_blank", "noopener");
          };
          cardAtivo.querySelector(".btn-ativo-relatorio").onclick = () => {
            abrirModal(c.id);
            ativarSubAbaDrawer("inventario");
          };
          cardAtivo.querySelector(".btn-ativo-cross").onclick = () => {
            abrirModal(c.id);
            ativarSubAbaDrawer("abordagem");
            gerarScriptPorTipo("cross_sell_ativo", "btn-gerar-cross-ativo");
          };
          gridAtivos.appendChild(cardAtivo);
        });
      }

      const totalLeads = leadsMap.size;
      const cfg = obterConfig();
      renderizarPainelHoje({ counts, valorPipeline, valorFechado, valorMRR, meta: cfg.meta });

      // Tabela Principal
      document.getElementById("contagem-filtrada").textContent = `${filtrados.length} empresas exibidas`;

      if (!filtrados.length) {
        const mensagem = tbody.insertRow().insertCell();
        mensagem.colSpan = 8;
        mensagem.className = "p-5 text-slate-400";
        mensagem.textContent = totalLeads ? "Nenhum lead corresponde aos filtros." : "Nenhum lead cadastrado.";
      }

      filtrados.forEach((lead) => {
        const st = modeloLead(lead).etapa;
        const temScript = Boolean(lead.mensagemIA && lead.mensagemIA.trim() !== "");
        const celular = ehCelularBrasil(lead.telefone);
        const score = calcularScoreTI(lead);
        const tagsHtml = Array.isArray(lead.tags)
          ? lead.tags.map((t) => `<span class="text-[9px] px-1.5 py-0.2 rounded bg-purple-500/15 text-purple-300">${escaparHtml(t)}</span>`).join(" ")
          : "";

        const urlEmpresa = siteDoLead(lead).linkCadastrado;
        const tr = document.createElement("tr");
        tr.className = "hover:bg-slate-800/40 transition";
        tr.innerHTML = `
          <td class="px-4 py-3.5"><input type="checkbox" class="row-check rounded bg-slate-950 border-slate-700 text-emerald-500" ${selecionadosSet.has(lead.id) ? "checked" : ""} /></td>
          <td class="px-4 py-3.5 font-medium text-white">
            <strong class="empresa-titulo">${escaparHtml(modeloLead(lead).nome)}</strong> ${modeloLead(lead).precisaEnriquecimento ? '<button type="button" class="enriquecer-linha dr-funil-acao text-amber-300">Completar cadastro</button>' : ""}
            <div class="empresa-meta">${[modeloLead(lead).nicho,modeloLead(lead).cidade,lead.bairro,lead.decisor].filter(Boolean).map(escaparHtml).join(" · ")}</div>
            <div class="empresa-dado"><span>${rotuloSite(lead)}</span><div>${urlEmpresa ? `<a target="_blank" rel="noopener noreferrer" href="${escaparHtml(urlEmpresa)}">${escaparHtml(lead.website)} ↗</a>` : escaparHtml(lead.website || "URL não informada")}</div></div>
            ${lead.siteDeclarado ? '<p>Cliente informou: '+(lead.siteDeclarado==="com_site"?"tem site":"sem site")+(lead.siteDeclaradoEm?' · '+escaparHtml(new Date(lead.siteDeclaradoEm).toLocaleDateString("pt-BR")):'')+'</p>' : ''}
            <div class="revisoes"></div>
            <div class="empresa-dado"><span>Endereço</span><div>${escaparHtml(lead.endereco || "Endereço não informado")}</div></div>
            ${lead.origem==="Google Maps" ? `<a class="empresa-mapa" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(lead.nome||lead.categoria)}&amp;query_place_id=${encodeURIComponent(lead.placeId)}">Ver no Google Maps ↗</a>` : ""}
            ${(nomesMaps.get(lead.id)?.attributions||[]).map(a=>escaparHtml(a.provider||"")).join(" · ")}
            ${pendenteDuplicado(lead) ? '<button class="revisar-duplicado text-amber-300">Possível duplicado · comparar</button>' : ""}
            ${tagsHtml ? `<div class="flex flex-wrap gap-1 mt-1">${tagsHtml}</div>` : ""}
          </td>
          <td class="px-4 py-3.5"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${score >= 75 ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-800 text-slate-400"}">${escaparHtml(score ?? "—")}</span></td>
          <td class="px-4 py-3.5 text-slate-300">
            <div class="flex items-center gap-1.5">
              <span>${escaparHtml(lead.telefone)}</span>
              <button class="btn-copiar-fone text-slate-500 hover:text-white" title="Copiar telefone">📋</button>
            </div>
            <span class="block text-[10px] ${celular ? "text-emerald-400" : "text-slate-500"}">${rotuloTelefone(lead)}</span>
          </td>
          <td class="px-4 py-3.5">
            <div class="flex flex-wrap items-center gap-1">
              ${escaparHtml(modeloLead(lead).servico || "A definir")}
            </div>
            ${lead.website ? `<a href="${escaparHtml(enderecoWeb(lead.website))}" rel="noopener noreferrer" target="_blank" class="block text-[11px] text-slate-400 hover:text-sky-400 mt-1 truncate max-w-[180px]">${escaparHtml(lead.website)}</a>` : ""}
          </td>
          <td class="px-4 py-3.5">
            <span class="uppercase text-[10px] font-bold text-slate-200 block">${escaparHtml(ETAPAS_LEAD[st])}</span>
            <div class="text-[10px] text-slate-400">IA: ${escaparHtml(estadoIA(lead))} · ${escaparHtml(formatarMoeda(modeloLead(lead).valorEstimado))}</div>
            ${temScript ? `<span class="text-[10px] text-emerald-400">✓ Script pronto</span>` : `<span class="text-[10px] text-slate-500">Sem script</span>`}
          </td>
          <td class="px-4 py-3.5"><div class="text-xs text-emerald-300">${escaparHtml(oportunidade(lead))}</div><strong>${escaparHtml(lead.acaoPlanejada || lead.tarefaComercial || "A definir")}</strong><span class="block text-xs ${textoRetorno(lead) === "A definir" ? "text-amber-300" : "text-slate-400"}">${escaparHtml(textoRetorno(lead))}</span><button type="button" class="editar-retorno dr-funil-acao">Definir retorno</button></td>
          <td class="px-4 py-3.5 text-right">
            <div class="inline-flex items-center gap-1.5">
              <button class="btn-wa-rapido px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 font-semibold transition" title="Chamar no WhatsApp">WA</button>
              <button class="btn-abrir px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 font-semibold text-white transition">Abrir</button>
            </div>
          </td>
        `;
        for (const [campo,candidato] of Object.entries(lead.revisaoFonte || {})) {
          const box = document.createElement("div");
          box.className = "mt-2 border-l-2 border-amber-400 pl-2";
          box.textContent = campo+" · Cadastrado: "+(lead[campo] || "em branco")+" · "+(lead.origem || "Fonte")+": "+candidato;
          for (const [label,usar] of [["Manter cadastrado",false],["Usar da fonte",true]]) {
            const btn = document.createElement("button");
            btn.className = "block text-emerald-300";
            btn.textContent = label;
            btn.onclick = async () => {
              btn.disabled = true;
              try {
                await httpsCallable(functions,"decidirFonte")({id:lead.id,campo,candidato,atual:lead[campo] || "",usar});
                await relerBase(workspaceId); renderizarTudo();
              } catch(err) { showToast(err.message,"erro"); btn.disabled=false; }
            };
            box.append(btn);
          }
          tr.querySelector(".revisoes").append(box);
        }
        tr.querySelector(".editar-retorno").onclick=() => abrirRetorno([lead.id], lead);
        const revisar=tr.querySelector(".revisar-duplicado");
        if(revisar)revisar.onclick=() => compararLeadDuplicado(lead);
        tr.querySelector(".row-check").onchange = (e) => {
          marcarLead(lead.id, e.target.checked);
        };
        tr.querySelector(".btn-copiar-fone").onclick = async (e) => {
          e.stopPropagation();
          await navigator.clipboard.writeText(lead.telefone || "");
          showToast("Telefone copiado!");
        };
        tr.querySelector(".btn-wa-rapido").onclick = async (e) => {
          e.stopPropagation();
          if (lead.naoContatar) return showToast("Contato bloqueado.", "info");
      const digitos = (lead.telefone || "").replace(/\D/g, "");
          const fone = numeroWhatsAppBR(digitos);
          if (!fone) return showToast("Confira o telefone e o DDD do lead.","erro");
          const texto = (lead.mensagemIA || "").trim();
          window.open(`https://wa.me/${fone}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`, "_blank", "noopener");
          if (currentUser && (lead.statusFunil || "novo") === "novo") {
            await updateDoc(doc(db, "tenants", workspaceId, "leads", lead.id), {
              statusFunil: "contatado",
              ultimoContatoEm: serverTimestamp(),
              historico: arrayUnion(`${formatarDataHoraAtual()} • Abordado via WhatsApp (Ação Rápida)`),
              atualizadoEm: serverTimestamp(),
            });
          }
        };
        tr.querySelector(".btn-abrir").onclick = () => abrirModal(lead.id);
        const completar = tr.querySelector(".enriquecer-linha");
        if (completar) completar.onclick = () => abrirEnriquecimentoLead(lead.id);
        tbody.appendChild(tr);
      });

      Object.keys(counts).forEach((k) => {
        document.getElementById(`count-${k}`).textContent = countsKanban[k];
      });
      document.getElementById("nav-badge-total").textContent = totalLeads;
      document.getElementById("nav-badge-ativos").textContent = counts.fechado;
      const badgeTarefas = document.getElementById("nav-badge-tarefas");
      badgeTarefas.textContent = tarefasHojeCount;
      badgeTarefas.classList.toggle("hidden", tarefasHojeCount === 0);

      document.getElementById("top-novos").textContent = counts.novo;
      document.getElementById("top-tarefas").textContent = tarefasHojeCount;
      document.getElementById("top-preventivas").textContent = preventivasCount;
      document.getElementById("top-fechados").textContent = counts.fechado;
      document.getElementById("count-fila-pronta").textContent = filaProntaCount;
      document.getElementById("sidebar-fila-count").textContent = filaProntaCount;
      atualizarBotaoLote();
      renderizarInboxWhatsApp();
      const fichaAberta = leadsMap.get(leadSelecionadoId);
      if (fichaAberta) sincronizarControleIA(fichaAberta, "modal-ia-auto", "modal-estado-ia");
    }

    // Drag & Drop Kanban
    document.querySelectorAll(".kanban-dropzone").forEach((zone) => {
      zone.ondragover = (e) => e.preventDefault();
      zone.ondrop = event => {
        event.preventDefault();
        const lead = leadsMap.get(draggedLeadId);
        draggedLeadId = null;
        if (!lead || !currentUser || modeloLead(lead).etapa === zone.dataset.status) return;
        abrirMudancaEtapa([lead.id], zone.dataset.status, lead);
      };
    });

    // Busca OpenStreetMap + Paginação
    const fonteBusca=document.getElementById("fonte-busca");
    const painelGoogle=document.getElementById("resultados-google");
    fonteBusca.onchange=()=>{
      ultimoNextPageToken=null;
      ultimaBuscaParams=null;
      painelGoogle.replaceChildren();
      painelGoogle.hidden=true;
      document.getElementById("barra-paginacao").classList.add("hidden");
      document.getElementById("credito-osm").hidden=fonteBusca.value==="google";
    };
    async function executarBusca(usarPaginacao = false) {
      const termo = inputNichoCombo.value.trim();
      const cidade = document.getElementById("input-cidade").value.trim();
      if (!termo || !cidade) return;

      const btn = document.getElementById("btn-buscar");
      const btnMais = document.getElementById("btn-buscar-mais");
      const barra = document.getElementById("barra-paginacao");
      const status = document.getElementById("status-busca");

      btn.disabled = true;
      btnMais.disabled = true;
      if(!usarPaginacao){
        btnMais.classList.add("hidden");
        ultimoNextPageToken=null;
        ultimaBuscaParams=null;
      }
      fonteBusca.disabled = true;
      btn.textContent = "Buscando...";
      barra.classList.remove("hidden");
      status.textContent = usarPaginacao
        ? "Carregando a próxima página..."
        : `A consultar "${termo}" em ${cidade}...`;

      const params = usarPaginacao && ultimaBuscaParams
        ? { ...ultimaBuscaParams, pageToken: ultimoNextPageToken }
        : {
            termo,
            cidade,
            apenasSemSite: document.getElementById("check-sem-site").checked,
            pageToken: null,
          };

      try {
        const agencia = workspaceId;
        const sessao = currentUser;
        const google = fonteBusca.value === "google";
        const res = google ? await httpsCallable(functions,"buscarGoogleMaps")(params) : await buscarLeadsOSM(params);
        if (agencia !== workspaceId || sessao !== currentUser) return;
        if (google) for (const place of res.data.places) nomesMaps.set(place.id,place);
        if (res.data.total) {
          document.getElementById("filtro-texto").value="";
          for (const id of ["filtro-bairro","filtro-oferta","filtro-etapa","filtro-ordenacao"]) document.getElementById(id).selectedIndex=0;
          document.getElementById("filtro-hoje").value="";
        }
        salvarCidadeRecente(params.cidade);
        ultimaBuscaParams = { termo: params.termo, cidade: params.cidade, apenasSemSite: params.apenasSemSite };
        ultimoNextPageToken = res.data.nextPageToken || null;

        status.textContent = `Extração concluída: ${res.data.total} processados, ${res.data.novos} novos, ${res.data.atualizados || 0} atualizados, ${res.data.revisar || 0} para revisão.`;
        btnMais.classList.toggle("hidden", !ultimoNextPageToken);
        try {
          await relerBase(agencia);
          renderizarTudo();
          if (agencia !== workspaceId || sessao !== currentUser) return;
          if ((res.data.leads || []).some(l => !leadsMap.has(l.id || l.placeId))) throw Error("A base ainda não confirmou todos os registros.");
          showToast(`${res.data.novos} novos leads na base.`);
        } catch (err) {
          status.textContent += " Falha ao atualizar a lista: " + err.message;
        }
      } catch (err) {
        console.error(err);
        status.textContent = "Erro ao buscar leads: " + (err.message || "verifique as chaves de API.");
        showToast("Erro na busca: " + err.message, "erro");
      } finally {
        btn.disabled = false;
        btnMais.disabled = false;
        fonteBusca.disabled=false;
        btn.textContent = "Buscar Leads";
      }
    }

    document.getElementById("form-busca").onsubmit = (e) => {
      e.preventDefault();
      executarBusca(false);
    };
    document.getElementById("btn-buscar-mais").onclick = () => executarBusca(true);

    // Cadastro Manual
    // Geração em Lote
    document.getElementById("btn-gerar-lote").onclick = async () => {
      const ids = Array.from(selecionadosSet);
      if (ids.length === 0) return;
      const btn = document.getElementById("btn-gerar-lote");
      const cfg = obterConfig();
      btn.disabled = true;

      let concluidos = 0;
      let processados = 0;
      for (const id of ids) {
        processados++;
        btn.textContent = `A gerar TI ${processados}/${ids.length}...`;
        const lead = leadsMap.get(id);
        try {
          await gerarAbordagemLead({
            leadId: id,
            tipoOferta: "ti",
            totalConcorrentes: lead ? contarConcorrentesMesmoNicho(lead) : 0,
            assinaturaCustom: cfg.assinatura,
            instrucaoExtra: cfg.instrucaoIA,
          });
          concluidos++;
          selecionadosSet.delete(id);
        } catch (err) {
          console.error(`Falha no lead ${id}:`, err);
        }
      }

      document.getElementById("check-todos").checked = false;
      btn.innerHTML = `✦ Lote TI (<span id="contador-selecionados">0</span>)`;
      atualizarBotaoLote();
      renderizarTudo();
      showToast(`${concluidos} de ${ids.length} scripts gerados.`, concluidos === ids.length ? "sucesso" : "info");
    };

    // Fila Inteligente Anti-Ban (Filtros Nicho/Bairro/Celular, Spintax e Jitter Min/Max)
    let mensagemPadraoFila = "";
    let idsSelecionadosFila = [];
    let filaOcupada = false;
    const leadsPercorridosFila = new Set();
    const campoMensagemFila = document.getElementById("cadencia-texto");
    const campanhaFila = document.getElementById("campanha-lote");
    const botaoRevisarFila = document.getElementById("btn-cadencia-lote-auto");
    const botaoEnviarLead = document.getElementById("btn-cadencia-enviar");
    const statusEnvioFila = document.getElementById("fila-status-envio");
    const statusConexaoFila = document.getElementById("fila-status-conexao");
    const verificarFila = document.getElementById("fila-verificar-conexao");
    function opcoesEnvioFila() {
      return {
        intervaloMinSeg: Number(document.getElementById("cadencia-min-seg").value),
        intervaloMaxSeg: Number(document.getElementById("cadencia-max-seg").value),
      };
    }
    async function verificarConexaoFila() {
      const sessao = currentUser, agencia = workspaceId;
      if (!agencia || verificarFila.disabled) return;
      verificarFila.disabled = true;
      statusConexaoFila.textContent = "Verificando…";
      try {
        const { data } = await statusConexoesHoje({});
        if (sessao === currentUser && agencia === workspaceId) {
          statusConexaoFila.textContent = (statusHoje[data.whatsapp] || statusHoje.indisponivel)[0];
        }
      } catch {
        if (sessao === currentUser && agencia === workspaceId) statusConexaoFila.textContent = "Falha na verificação";
      } finally { verificarFila.disabled = false; }
    }
    verificarFila.onclick = verificarConexaoFila;

    function impedimentoFila(lead) {
      if (!lead) return "Lead removido";
      if (pendenteDuplicado(lead)) return "Cadastro duplicado aguardando revisão";
      if (lead.naoContatar) return "Contato bloqueado";
      if (lead.statusFunil === "perdido") return "Lead perdido";
      if (lead.pausaPiloto || lead.aguardandoPessoa) return "Atendimento pausado";
      if ((lead.canalPreferido && lead.canalPreferido !== "WhatsApp") ||
          lead.oportunidade?.etapa === "perdido" ||
          (lead.oportunidade?.etapa === "adiado" && lead.oportunidade.quando > Date.now())) {
        return "Preferência ou oportunidade em pausa";
      }
      if (!numeroWhatsAppBR((lead.telefone || "").replace(/\D/g, ""))) return "Telefone inválido ou ausente";
      if (situacaoWhatsApp(lead) === "sem-wa") return "Número sem WhatsApp";
      return "";
    }

    function textoRetorno(lead) {
      const ficha = modeloLead(lead);
      if (ficha.retorno) return formatarRetornoLead(lead) + (ficha.retorno.hora ? "" : " · hora a confirmar");
      return lead.acaoPlanejada || lead.tarefaComercial || "A definir";
    }

    function compararLeadDuplicado(lead) {
      const dialog=document.getElementById("operacao-dialog"),area=document.getElementById("operacao-conteudo");
      const ref=doc(db,"tenants",workspaceId,"leads",lead.id), assinatura=assinaturaDuplicados(lead.id);
      document.getElementById("operacao-titulo").textContent = "Comparar cadastros";
      document.getElementById("operacao-ok").textContent = "Liberar esta ficha na fila";
      const linhas = [lead, ...[...duplicados.get(lead.id)].map(id => leadsMap.get(id)).filter(Boolean)];
      area.innerHTML = '<table class="text-left text-xs"><tr><th>Lead</th><th>Fonte</th><th>Telefone</th><th>Site</th><th>Endereço</th></tr>' +
        linhas.map(l => "<tr>" + [modeloLead(l).nome, l.origem, l.telefone, l.website, l.endereco].map(v =>
          "<td class='p-2'>" + escaparHtml(v || "—") + "</td>").join("") + "</tr>").join("") + "</table>";
      dialog.returnValue = "";
      dialog.onclose = async () => {
        if (dialog.returnValue !== "salvar") return;
        try {
          await updateDoc(ref, { revisaoDuplicados: assinatura });
          await relerBase(workspaceId);
          showToast("Ficha atualizada.");
        } catch (err) { showToast(err.message, "erro"); }
      };
      dialog.showModal();
    }
    function popularFiltrosFila() {
      const selNicho = document.getElementById("fila-filtro-nicho");
      const selBairro = document.getElementById("fila-filtro-bairro");
      const nichos = new Set();
      const bairros = new Set();
      leadsMap.forEach((l) => {
        if (l.categoria) nichos.add(l.categoria.trim());
        if (l.bairro) bairros.add(l.bairro.trim());
      });
      selNicho.innerHTML = `<option value="todos">Todos os nichos</option>` + Array.from(nichos).sort().map((n) => `<option value="${escaparHtml(n)}">${escaparHtml(n)}</option>`).join("");
      selBairro.innerHTML = `<option value="todos">Todos os bairros</option>` + Array.from(bairros).sort().map((b) => `<option value="${escaparHtml(b)}">${escaparHtml(b)}</option>`).join("");
    }

    function recalcularFilaCadencia() {
      const base = idsSelecionadosFila.length
        ? idsSelecionadosFila.map(id => leadsMap.get(id) || { id, nome: id })
        : Array.from(leadsMap.values()).filter(lead => (lead.statusFunil || "novo") === "novo" && !impedimentoFila(lead));

      const nichoFiltro = document.getElementById("fila-filtro-nicho").value;
      const bairroFiltro = document.getElementById("fila-filtro-bairro").value;
      const apenasCel = document.getElementById("fila-apenas-celular").checked;

      filaCadencia = base.filter(lead =>
        !leadsPercorridosFila.has(lead.id) &&
        (nichoFiltro === "todos" || (lead.categoria || "").trim() === nichoFiltro) &&
        (bairroFiltro === "todos" || (lead.bairro || "").trim() === bairroFiltro) &&
        (!apenasCel || ehCelularBrasil(lead.telefone))
      );
      indiceCadencia = 0;
      renderizarItemCadencia();
    }

    function iniciarCadencia(ids = Array.from(selecionadosSet)) {
      if (filaOcupada || loteEmAndamento) return;
      idsSelecionadosFila = ids;
      leadsPercorridosFila.clear();
      popularFiltrosFila();
      const seletor = document.getElementById("template-fila");
      seletor.replaceChildren(new Option("Escolher template", ""));
      templatesDaFila(obterConfig()).forEach((template, indice) => {
        seletor.add(new Option(template.nome || `Template ${indice + 1}`, template.texto));
      });
      document.getElementById("fila-apenas-celular").checked = !idsSelecionadosFila.length;
      mensagemPadraoFila = "";
      campanhaFila.value = idsSelecionadosFila.length ? "manual" : "auto";
      recalcularFilaCadencia();
      if (!filaCadencia.length && !idsSelecionadosFila.length) {
        showToast("Nenhum lead disponível com os filtros da fila.", "info");
        return;
      }
      const config = obterConfig();
      document.getElementById("fila-horario-config").textContent =
        `Seg–sex, ${config.horarioInicio || "08:00"}–${config.horarioFim || "18:30"}` +
        (config.permitirSabado ? " · Sáb 08:30–12:30" : "") + " · Brasília";
      statusEnvioFila.textContent = "";
      document.getElementById("cadencia-modal").classList.remove("hidden");
      verificarConexaoFila();
    }

    document.getElementById("btn-modo-cadencia").onclick = () => iniciarCadencia();
    document.getElementById("btn-cadencia-sidebar").onclick = () => iniciarCadencia();
    ["fila-filtro-nicho", "fila-filtro-bairro", "fila-apenas-celular"].forEach((id) => {
      document.getElementById(id).onchange = recalcularFilaCadencia;
    });

    function aplicarTemplateFila(texto) {
      mensagemPadraoFila = texto;
      campoMensagemFila.value = texto;
      campanhaFila.value = "manual";
    }

    campoMensagemFila.addEventListener("input", () => {
      document.getElementById("template-fila").selectedIndex = 0;
      aplicarTemplateFila(campoMensagemFila.value);
    });
    document.getElementById("template-fila").onchange = event => {
      aplicarTemplateFila(event.currentTarget.value);
    };

    function bloquearAcoesFila(ocupada) {
      filaOcupada = ocupada;
      for (const id of ["btn-fechar-cadencia", "cadencia-texto", "campanha-lote", "template-fila", "fila-filtro-nicho", "fila-filtro-bairro", "fila-apenas-celular"]) {
        document.getElementById(id).disabled = ocupada;
      }
      atualizarAcoesFila();
    }

    function atualizarAcoesFila() {
      const lead = filaCadencia[indiceCadencia];
      document.getElementById("btn-cadencia-pular").disabled = filaOcupada || !lead;
      botaoRevisarFila.disabled = filaOcupada || !lead;
      botaoEnviarLead.disabled = filaOcupada || !lead || Boolean(impedimentoFila(leadsMap.get(lead.id)));
    }

    function renderizarItemCadencia() {
      atualizarAcoesFila();
      if (filaCadencia.length === 0) {
        document.getElementById("cadencia-progresso").textContent = "0 leads filtrados";
        document.getElementById("cadencia-nome").textContent = "Nenhum lead corresponde ao filtro";
        document.getElementById("cadencia-info").textContent = "Ajuste os filtros acima";
        document.getElementById("cadencia-oferta").textContent = "";
        campoMensagemFila.value = mensagemPadraoFila;
        return;
      }
      if (indiceCadencia >= filaCadencia.length) {
        document.getElementById("cadencia-modal").classList.add("hidden");
        showToast("Fila de disparo concluída!");
        return;
      }
      const lead = filaCadencia[indiceCadencia];
      document.getElementById("cadencia-progresso").textContent = `Lead ${indiceCadencia + 1} de ${filaCadencia.length}`;
      document.getElementById("cadencia-nome").textContent = modeloLead(lead).nome;
      document.getElementById("cadencia-info").textContent = [lead.categoria,lead.telefone,lead.canalPreferido,lead.horarioPreferido,...(lead.horarios || []),impedimentoFila(leadsMap.get(lead.id))].filter(Boolean).join(" · ");
      const badge = document.getElementById("cadencia-oferta");
      badge.textContent = lead.ofertaSugerida || "Site / Google Ads";
      badge.className = "text-[10px] px-2 py-0.5 rounded-full font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30";

      campoMensagemFila.value = idsSelecionadosFila.length ? mensagemPadraoFila : mensagemPadraoFila || lead.mensagemIA || "";
    }

    document.getElementById("btn-fechar-cadencia").onclick = () => document.getElementById("cadencia-modal").classList.add("hidden");
    document.getElementById("btn-cadencia-pular").onclick = () => {
      const lead = filaCadencia[indiceCadencia];
      if (filaOcupada || !lead) return;
      leadsPercorridosFila.add(lead.id);
      indiceCadencia++;
      renderizarItemCadencia();
    };

    document.getElementById("btn-cadencia-enviar").onclick = async () => {
      const lead = leadsMap.get(filaCadencia[indiceCadencia]?.id);
      if (filaOcupada || !lead || !currentUser) return;
      const impedimento = impedimentoFila(lead);
      if (impedimento) return showToast(impedimento, "info");
      const textoBruto = campoMensagemFila.value.trim();
      if (!textoBruto) {
        showToast("Digite uma mensagem padrão antes de enviar.", "erro");
        return;
      }
      const btn = botaoEnviarLead;
      bloquearAcoesFila(true);
      btn.textContent = "Aguardando envio…";
      statusEnvioFila.textContent = "Aguardando o intervalo e a confirmação da Evolution.";
      try {
        const { data } = await enviarWhatsappEvolution({
          leadId: lead.id, mensagem: textoBruto, envioFila: true, avancarSemWhatsApp: true, ...opcoesEnvioFila(),
        });
        if (data?.semWhatsApp) {
          const atual = leadsMap.get(lead.id);
          if (atual) atual.whatsappVerificado = { numero: data.numero, existe: false };
          statusEnvioFila.textContent = `${lead.nome}: número sem WhatsApp. Lead pulado.`;
          showToast(statusEnvioFila.textContent, "info");
        } else {
          statusEnvioFila.textContent = data?.aviso || `Envio confirmado para ${lead.nome}.`;
          showToast(statusEnvioFila.textContent, data?.aviso ? "info" : "sucesso");
        }
        leadsPercorridosFila.add(lead.id);
        indiceCadencia++;
        renderizarItemCadencia();
      } catch (err) {
        statusEnvioFila.textContent = err.message;
        showToast(err.message, "erro");
        verificarConexaoFila();
      } finally {
        bloquearAcoesFila(false);
        btn.textContent = "Enviar via API & Próximo 🤖";
      }
    };

    const revisarFila = httpsCallable(functions, "revisarFila");
    const dialogFila = document.getElementById("revisao-fila");
    const confirmarFila = document.getElementById("confirmar-fila");
    let itensParaEnvio = [];
    let templatesEmAplicacao = new Set();

    function atualizarConfirmacaoRevisao() {
      confirmarFila.disabled = templatesEmAplicacao.size > 0 || !itensParaEnvio.length ||
        itensParaEnvio.some(item => !item.texto);
    }

    function criarSeletorTemplateRevisao(item, editor, descricao, templates, pendentes) {
      const bloco = document.createElement("div");
      bloco.className = "flex flex-wrap items-center gap-2 mt-2 text-xs";
      const seletor = document.createElement("select");
      seletor.className = "rounded-lg bg-slate-950 border border-slate-700 p-2 text-slate-200";
      seletor.setAttribute("aria-label", "Escolher template para " + item.nome);
      seletor.add(new Option("Escolher template", ""));
      seletor.options[0].disabled = true;
      templates.forEach((template, i) => seletor.add(new Option(template.nome || `Template ${i + 1}`, String(i))));
      const aviso = document.createElement("small");
      aviso.setAttribute("role", "status");
      aviso.className = "text-slate-300";
      seletor.disabled = !templates.length;
      if (!templates.length) aviso.textContent = "Nenhum template cadastrado.";
      let ultimaEscolha = "";
      seletor.onchange = async () => {
        const template = templates[Number(seletor.value)];
        if (!template || pendentes.has(item.id)) return;
        const sessao = currentUser, agencia = workspaceId;
        const atual = () => currentUser === sessao && workspaceId === agencia &&
          templatesEmAplicacao === pendentes && dialogFila.open && itensParaEnvio.includes(item);
        pendentes.add(item.id);
        seletor.disabled = true;
        editor.disabled = true;
        aviso.textContent = "Aplicando template…";
        atualizarConfirmacaoRevisao();
        try {
          const { data } = await revisarFila({ leadIds: [item.id], modo: "manual", manual: template.texto });
          if (!atual()) return;
          const revisado = data.itens.find(candidato => candidato.id === item.id);
          if (revisado?.exclusao) throw Error(revisado.exclusao);
          if (!revisado?.texto?.trim() || revisado.numero !== item.numero) {
            throw Error("Cadastro alterado ou mensagem vazia. Reabra a revisão.");
          }
          Object.assign(item, revisado, { texto: revisado.texto.trim() });
          editor.value = item.texto;
          descricao.textContent = descreverItemRevisao(item);
          ultimaEscolha = seletor.value;
          aviso.textContent = "Template aplicado.";
        } catch (err) {
          if (atual()) {
            seletor.value = ultimaEscolha;
            aviso.textContent = err.message || "Não foi possível aplicar o template.";
          }
        } finally {
          pendentes.delete(item.id);
          if (atual()) {
            seletor.disabled = false;
            editor.disabled = false;
            atualizarConfirmacaoRevisao();
          }
        }
      };
      bloco.append(seletor, aviso);
      return bloco;
    }

    function descreverItemRevisao(item) {
      return item.exclusao ? item.nome + " — Excluído: " + item.exclusao :
        [item.nome + " • " + item.numero, item.motivo + " • " + item.oferta].join("\n");
    }

    botaoRevisarFila.onclick = async () => {
      if (filaOcupada) return;
      const pendentes = filaCadencia.slice(indiceCadencia);
      if (!pendentes.length) return;
      const modo = campanhaFila.value;
      const manual = (idsSelecionadosFila.length ? mensagemPadraoFila : campoMensagemFila.value).trim();
      if (modo === "manual" && !manual) {
        showToast("Escolha um template ou digite a mensagem do lote.", "info");
        campoMensagemFila.focus();
        return;
      }

      bloquearAcoesFila(true);
      const sessao = currentUser;
      const agencia = workspaceId;
      try {
        const elegiveis = [];
        const revisados = new Map();
        for (const lead of pendentes) {
          const exclusao = impedimentoFila(leadsMap.get(lead.id));
          if (exclusao) revisados.set(lead.id, { nome: lead.nome, exclusao });
          else elegiveis.push(lead.id);
        }
        if (elegiveis.length) {
          const { data } = await revisarFila({ leadIds: elegiveis, modo, manual });
          for (const item of data.itens) revisados.set(item.id, item);
        }
        if (currentUser !== sessao || workspaceId !== agencia) return;
        const itens = pendentes.map(lead => revisados.get(lead.id) ||
          { nome: lead.nome, exclusao: "Sem resultado na revisão" });
        const lista = document.getElementById("revisao-itens");
        lista.replaceChildren();
        templatesEmAplicacao = new Set();
        const templates = templatesDaFila(obterConfig()).filter(template => template.texto?.trim());
        for (const item of itens) {
          const linha = document.createElement("div");
          linha.className = "py-3 border-b border-slate-700 whitespace-pre-line";
          const descricao = document.createElement("p");
          descricao.textContent = descreverItemRevisao(item);
          linha.append(descricao);
          if (!item.exclusao) {
            const editor = document.createElement("textarea");
            editor.className = "block w-full rounded-lg bg-slate-950 border border-slate-700 p-2 mt-2 text-xs";
            editor.rows = 3;
            editor.setAttribute("aria-label", "Mensagem para " + item.nome);
            editor.value = item.texto;
            editor.oninput = () => {
              item.texto = editor.value.trim();
              atualizarConfirmacaoRevisao();
            };
            linha.append(criarSeletorTemplateRevisao(item, editor, descricao, templates, templatesEmAplicacao), editor);
          }
          lista.append(linha);
        }
        itensParaEnvio = itens.filter(item => !item.exclusao);
        document.getElementById("revisao-resumo").textContent = itensParaEnvio.length + " para envio • " + (itens.length - itensParaEnvio.length) + " excluídos";
        atualizarConfirmacaoRevisao();
        dialogFila.showModal();
      } catch (err) { showToast(err.message, "erro"); }
      finally { bloquearAcoesFila(false); }
    };
    confirmarFila.onclick = async () => {
      if (filaOcupada || !dialogFila.open || confirmarFila.disabled) return;
      const itens = itensParaEnvio;
      const sessao = currentUser, agencia = workspaceId;
      const execucao = crypto.randomUUID();
      const consultar = httpsCallable(functions, "consultarProgressoFila");
      const concluirPainel = acompanharFila(() => consultar({ execucao }),
        () => sessao === currentUser && agencia === workspaceId);
      itensParaEnvio = [];
      bloquearAcoesFila(true);
      confirmarFila.disabled = true;
      dialogFila.close();
      const janela = document.getElementById("cadencia-modal");
      const minimizar = document.getElementById("btn-minimizar-cadencia");
      const restaurar = document.getElementById("progresso-fila-restaurar");
      const fecharFila = document.getElementById("btn-fechar-cadencia");
      minimizar.classList.remove("hidden");
      fecharFila.classList.add("hidden");
      minimizar.onclick = () => {
        janela.classList.add("hidden");
        restaurar.classList.remove("hidden");
        restaurar.focus();
      };
      restaurar.onclick = () => {
        janela.classList.remove("hidden");
        restaurar.classList.add("hidden");
        minimizar.focus();
      };
      minimizar.focus();
      statusEnvioFila.textContent = "Envio em andamento. O servidor verifica o intervalo e o horário antes de cada mensagem.";
      try {
        const { data } = await dispararFilaWhatsapp({
          execucao, leadIds: itens.map(item => item.id), itensAprovados: itens, ...opcoesEnvioFila(),
        });
        for (const id of data.concluidos || []) leadsPercorridosFila.add(id);
        const foraDaCota = itens.length - data.total;
        const mensagem = data.enviados + " de " + itens.length + " enviados." +
          (foraDaCota > 0 ? " " + foraDaCota + " ficaram fora da cota diária." : "") +
          (data.interrompido ? " " + data.interrompido : "") +
          (data.erros.length ? " " + data.erros.join(" • ") : "");
        concluirPainel(mensagem);
        if (sessao !== currentUser || agencia !== workspaceId) return;
        statusEnvioFila.textContent = mensagem;
        showToast(mensagem, data.enviados === itens.length ? "sucesso" : "info");
        if (data.interrompido) verificarConexaoFila();
        if (data.enviados === itens.length) document.getElementById("cadencia-modal").classList.add("hidden");
        else recalcularFilaCadencia();
      } catch (err) {
        concluirPainel(err.message || "Não foi possível concluir o acompanhamento.");
        if (sessao !== currentUser || agencia !== workspaceId) return;
        statusEnvioFila.textContent = err.message;
        showToast(err.message, "erro");
        verificarConexaoFila();
      }
      finally {
        minimizar.classList.add("hidden");
        restaurar.classList.add("hidden");
        fecharFila.classList.remove("hidden");
        minimizar.onclick = null;
        restaurar.onclick = null;
        bloquearAcoesFila(false);
      }
    };

    // Roteirizador Google Maps por Bairro / Seleção
    document.getElementById("btn-rota-maps").onclick = () => {
      const ids = Array.from(selecionadosSet);
      const alvos = ids.length > 0 ? ids.map((id) => leadsMap.get(id)).filter(Boolean) : obterLeadsFiltrados().slice(0, 8);
      if (alvos.length === 0) {
        showToast("Selecione ou filtre empresas para traçar a rota.", "info");
        return;
      }
      const paradas = alvos.map((l) => encodeURIComponent(l.endereco || l.nome)).join("/");
      window.open(`https://www.google.com/maps/dir/${paradas}`, "_blank", "noopener");
    };

    // Envio de Resposta Manual Direta dentro do Chat do Drawer
    document.getElementById("btn-enviar-chat-manual").onclick = async () => {
      if (!leadSelecionadoId || !currentUser) return;
      const input = document.getElementById("input-chat-manual");
      const msg = input.value.trim();
      if (!msg) return;
      const btn = document.getElementById("btn-enviar-chat-manual");
      btn.disabled = true;
      try {
        await enviarWhatsappEvolution({
          leadId: leadSelecionadoId,
          mensagem: msg,
        });
        input.value = "";
        showToast("Resposta enviada pelo CRM!");
        abrirModal(leadSelecionadoId);
      } catch (err) {
        showToast("Erro ao enviar: " + err.message, "erro");
      } finally {
        btn.disabled = false;
      }
    };

    // Exportar CSV
    document.getElementById("btn-exportar-csv").onclick = () => {
      const lista = obterLeadsFiltrados();
      if (lista.length === 0) return;
      const cabecalho = ["Nome", "Enriquecer cadastro", "Decisor", "Nicho", "Cidade", "Bairro", "Score comercial",
        "Telefone", "WhatsApp", "Status do site", "URL do site", "Serviço de interesse", "Etapa do funil",
        "Valor estimado (R$)", "Tipo de receita", "Data de retorno", "Hora de retorno", "Estado da IA"];
      const linhas = lista.map(lead => {
        const ficha = modeloLead(lead);
        return [ficha.nome, ficha.precisaEnriquecimento ? "Sim" : "Não", lead.decisor, ficha.nicho, ficha.cidade, lead.bairro,
          calcularScoreTI(lead), ficha.telefone, rotuloTelefone(lead), STATUS_SITE[ficha.site.status], ficha.site.url,
          ficha.servico, ETAPAS_LEAD[ficha.etapa], ficha.valorEstimado, lead.tipoReceita === "pontual" ? "Avulso" : "Mensal",
          ficha.retorno?.data, ficha.retorno?.hora, ficha.ia].map(valor => {
            const texto = String(valor ?? "");
            const seguro = /^[=+@-]/.test(texto) ? "'" + texto : texto;
            return '"' + seguro.replace(/"/g, '""') + '"';
          }).join(";");
      });

      const blob = new Blob(["\uFEFF" + [cabecalho.join(";"), ...linhas].join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `dr-crm-leads-${hojeISO()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Arquivo CSV exportado!");
    };

    // DRAWER LATERAL DE DETALHES
    function renderizarTimeline(lead) {
      const box = document.getElementById("modal-timeline");
      const itens = Array.isArray(lead.historico) ? [...lead.historico].reverse() : [];
      if (itens.length === 0) {
        box.innerHTML = `<p class="text-slate-500">Nenhuma interação registada ainda.</p>`;
        return;
      }
      box.innerHTML = itens
        .map((txt) => `<div class="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">${escaparHtml(txt)}</div>`)
        .join("");
    }

    document.getElementById("retomar-piloto").onclick = async () => {
      const id = leadSelecionadoId;
      try {
        await updateDoc(doc(db,"tenants",workspaceId,"leads",id),{pausaPiloto:false,iaAutoAtiva:true,iaFalha:false,transbordoPendente:false,aguardandoPessoa:false,iaFallbackToken:null,fluxoSite:""});
        if (leadSelecionadoId === id) {
          document.getElementById("modal-ia-auto").disabled = false;
          document.getElementById("modal-ia-auto").checked = true;
          document.getElementById("retomar-piloto").classList.add("hidden");
          document.getElementById("status-aviso-piloto").textContent = "Atendimento reativado";
        }
      } catch (err) { showToast(err.message,"erro"); }
    };
    function abrirModal(leadId) {
      const lead = leadsMap.get(leadId);
      if (!lead) return;
      leadSelecionadoId = leadId;
      preencherOportunidade(lead, "principal");
      confirmarExclusaoPendente = false;
      document.getElementById("btn-excluir-lead").textContent = "Excluir Lead";

      const listaAtual = obterLeadsFiltrados();
      const idx = listaAtual.findIndex((l) => l.id === leadId);
      const btnPrev = document.getElementById("btn-drawer-prev");
      const btnNext = document.getElementById("btn-drawer-next");
      const posLabel = document.getElementById("drawer-posicao");

      if (idx >= 0) {
        posLabel.textContent = `${idx + 1} / ${listaAtual.length}`;
        btnPrev.disabled = idx === 0;
        btnNext.disabled = idx === listaAtual.length - 1;
        btnPrev.onclick = () => abrirModal(listaAtual[idx - 1].id);
        btnNext.onclick = () => abrirModal(listaAtual[idx + 1].id);
      } else {
        posLabel.textContent = "";
        btnPrev.disabled = true;
        btnNext.disabled = true;
      }

      const possuiSite = leadPossuiSite(lead);
      const celular = ehCelularBrasil(lead.telefone);
      const score = calcularScoreTI(lead);

      const scoreBadge = document.getElementById("modal-score-badge");
      scoreBadge.textContent = score === null ? "Score pendente" : `Score comercial ${score}/100`;
      scoreBadge.className = score >= 75
        ? "text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
        : "text-[10px] px-2 py-0.5 rounded-full font-bold bg-slate-800 text-slate-300";

      const crossBadge = document.getElementById("modal-cross-badge");
      crossBadge.textContent = rotuloSite(lead);
      crossBadge.className = possuiSite
        ? "text-[10px] px-2 py-0.5 rounded-full font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30"
        : "text-[10px] px-2 py-0.5 rounded-full font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30";

      const foneBadge = document.getElementById("modal-tipo-fone");
      foneBadge.textContent = rotuloTelefone(lead);
      foneBadge.className = celular
        ? "text-[10px] px-2 py-0.5 rounded-full font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
        : "text-[10px] px-2 py-0.5 rounded-full font-semibold bg-slate-800 text-slate-400";

      const dias = diasDesdeUltimoContato(lead);
      const fuBadge = document.getElementById("modal-followup-badge");
      if (lead.statusFunil === "contatado" && dias !== null && dias >= 2) {
        fuBadge.textContent = `Abordado há ${dias} dias`;
        fuBadge.classList.remove("hidden");
      } else {
        fuBadge.classList.add("hidden");
      }

      const toques = contarToquesWhatsApp(lead);
      document.getElementById("cadencia-toques-texto").textContent = `${toques} toque(s) no WhatsApp`;
      let dica = "Primeiro contato: qualificar o interesse";
      if ((lead.statusFunil || "") === "fechado") dica = "Cliente ativo: acompanhar serviços contratados";
      else if (toques === 1) dica = "2º Toque: Follow-up 48h";
      else if (toques >= 2) dica = "3º Toque: Última Tentativa";
      document.getElementById("cadencia-dica-texto").textContent = dica;

      document.getElementById("modal-categoria").textContent = lead.categoria || "";
      const ficha = modeloLead(lead);
      document.getElementById("modal-nome").textContent = ficha.nome;
      document.getElementById("modal-enriquecer").hidden = !ficha.precisaEnriquecimento;
      document.getElementById("modal-nome-editar").value = ficha.precisaEnriquecimento ? "" : ficha.nome;
      document.getElementById("modal-nicho-editar").value = ficha.nicho;
      document.getElementById("modal-cidade-editar").value = ficha.cidade;
      document.getElementById("modal-status-site").value = ficha.site.status;
      document.getElementById("modal-servico-interesse").value = ficha.servico;
      document.getElementById("modal-hora-retorno").value = ficha.retorno?.hora || "";
      document.getElementById("modal-estado-ia").textContent = ficha.ia;
      document.getElementById("modal-endereco").textContent = lead.endereco || "";
      const consulta = lead.ultimaConsulta ? new Date(lead.ultimaConsulta).toLocaleString("pt-BR") : "sem registro";
      document.getElementById("modal-fonte-consulta").textContent = (lead.origem || "Fonte não registrada")+" · Última consulta: "+consulta;
      document.getElementById("modal-avaliacoes").textContent = lead.rating > 0 && Number.isInteger(lead.totalAvaliacoes)
        ? "Avaliação: "+lead.rating.toLocaleString("pt-BR")+"/5 · "+lead.totalAvaliacoes+" avaliações" : "Avaliação não informada";
      document.getElementById("modal-horarios").textContent = lead.horarios?.length ? lead.horarios.join("\n") : "Horário não informado";

      // Links de Enriquecimento / Descoberta de Decisor
      const qEmpresa = encodeURIComponent(`${lead.nome} ${lead.cidadeBusca || ""}`);
      document.getElementById("link-pesquisa-google").href = `https://www.google.com/search?q=${qEmpresa}`;
      document.getElementById("link-pesquisa-insta").href = `https://www.google.com/search?q=site:instagram.com+${qEmpresa}`;
      document.getElementById("link-pesquisa-cnpj").href = `https://www.google.com/search?q=${encodeURIComponent(`${lead.nome} CNPJ sócios`)}`;

      document.getElementById("modal-telefone-input").value = lead.telefone || "";
      document.getElementById("modal-decisor").value = lead.decisor || "";
      exibirEtapaFicha(lead);
      const financeiroViaContrato = ficha.etapa === "fechado" && Boolean(lead.contrato);
      const dadosCobranca = contratoDoLead(lead);
      document.getElementById("modal-valor").value = (financeiroViaContrato ? dadosCobranca.valor : ficha.valorEstimado) || "";
      document.getElementById("modal-valor").readOnly = financeiroViaContrato;
      document.getElementById("modal-tipo-receita").value = dadosCobranca.cobranca;
      document.getElementById("modal-tipo-receita").disabled = financeiroViaContrato;
      document.getElementById("pref-canal").value=lead.canalPreferido||"";
      document.getElementById("pref-hora").value=lead.horarioPreferido||"";
      document.getElementById("fase-painel").value=lead.fasePainel||"";
      const entrega=document.getElementById("entrega-checklist");
      const tarefas=tarefasEntrega(lead);
      entrega.textContent=tarefas.length?"Checklist de entrega":"";
      for(const tarefa of tarefas){
        const label=document.createElement("label"),check=document.createElement("input");
        label.className="block";check.type="checkbox";check.checked=(lead.entregasFeitas||[]).includes(tarefa);check.value=tarefa;
        label.append(check," "+tarefa);entrega.append(label);
      }
      document.getElementById("modal-acao-comercial").value = lead.acaoPlanejada || "";
      document.getElementById("modal-data-retorno").value = lead.dataRetorno || "";
      document.getElementById("modal-bairro").value = lead.bairro || "";
      document.getElementById("modal-tags").value = Array.isArray(lead.tags) ? lead.tags.join(", ") : "";
      document.getElementById("modal-site-input").value = lead.website || "";
      document.getElementById("modal-site-input").placeholder = rotuloSite(lead);
      document.getElementById("modal-url-piloto").value = lead.pilotoPublicadoUrl || lead.urlPiloto || "";
      mostrarEtapaPiloto(lead);

      // Inventário TI
      const inv = lead.inventarioTI || {};
      document.getElementById("inv-pcs").value = inv.pcs || "";
      document.getElementById("inv-rede").value = inv.rede || "";
      document.getElementById("inv-impressoras").value = inv.impressoras || "";
      document.getElementById("inv-proxima-preventiva").value = inv.proximaPreventiva || "";
      document.getElementById("inv-sistema").value = inv.sistema || "";
      document.getElementById("modal-relatorio-ti").value = lead.relatorioTI || "";

      const audBox = document.getElementById("modal-auditoria-box");
      if (lead.auditoriaSite?.resumo) {
        document.getElementById("modal-auditoria").textContent = `Diagnóstico: ${lead.auditoriaSite.resumo}`;
        audBox.classList.remove("hidden");
      } else {
        audBox.classList.add("hidden");
      }

      document.getElementById("modal-mensagem-ia").value = lead.mensagemIA || "";
      sincronizarControleIA(lead, "modal-ia-auto", "modal-estado-ia");
      document.getElementById("retomar-piloto").classList.toggle("hidden", !lead.pausaPiloto);
      document.getElementById("status-aviso-piloto").textContent = lead.pausaPiloto ? "Pausado • aviso do briefing: "+(lead.avisoBriefing || "pendente") : "";
      const chatBox = document.getElementById("modal-chat-baloes");
      const chatMsgs = Array.isArray(lead.chatMensagens) ? lead.chatMensagens : [];
      if (chatMsgs.length > 0) {
        chatBox.innerHTML = chatMsgs.map((m) => {
          const isMe = m.autor === "dr_sistemas";
          return `<div class="flex flex-col ${isMe ? "items-end" : "items-start"}"><div class="max-w-[85%] px-3 py-2 rounded-xl ${isMe ? "bg-emerald-500/20 text-emerald-100 border border-emerald-500/30" : "bg-slate-800 text-slate-100"}"><p class="whitespace-pre-wrap">${escaparHtml(m.texto)}</p><span class="block text-[10px] opacity-60 mt-1">${escaparHtml(m.dataHora || "")}</span></div></div>`;
        }).join("");
      } else {
        chatBox.innerHTML = `<p class="text-slate-500">Nenhuma mensagem trocada via API ainda.</p>`;
      }
      document.getElementById("modal-briefing").value = lead.briefingPiloto || "";
      document.getElementById("modal-proposta").value = lead.propostaComercial || "";
      document.getElementById("modal-respostas-objecao").value = "";
      document.getElementById("input-objecao").value = "";
      document.getElementById("acoes-html-piloto").classList.toggle("hidden", !lead.htmlPiloto);

      renderizarTimeline(lead);
      document.getElementById("drawer-backdrop").classList.remove("hidden");
    }

    document.getElementById("btn-fechar-modal").onclick = () => {
      document.getElementById("drawer-backdrop").classList.add("hidden");
    };

    // Puxar preço padrão da tabela de configurações
    document.getElementById("btn-aplicar-preco-padrao").onclick = () => {
      const cfg = obterConfig();
      const modelo = document.getElementById("select-modelo-proposta").value;
      const mapaPrecos = {
        ti_mensal: [cfg.precoTiMensal, "recorrente"],
        ti_avulso: [cfg.precoTiAvulso, "pontual"],
        site_definitivo: [cfg.precoSite, "pontual"],
        google_ads: [cfg.precoAds, "recorrente"],
      };
      const [val, tipo] = mapaPrecos[modelo] || [0, "recorrente"];
      document.getElementById("modal-valor").value = val;
      document.getElementById("modal-tipo-receita").value = tipo;
      showToast(`Valor padrão aplicado: ${formatarMoeda(val)}`);
    };

    async function gerarScriptPorTipo(tipoOferta, botaoId) {
      if (!leadSelecionadoId) return;
      const botoes = ["btn-gerar-ti", "btn-gerar-site", "btn-gerar-ads", "btn-gerar-cross-ativo", "btn-gerar-followup", "btn-gerar-ultima", "btn-gerar-piloto-pronto"];
      const alvo = document.getElementById(botaoId);
      const textoOriginal = alvo ? alvo.textContent : "";
      const lead = leadsMap.get(leadSelecionadoId);
      const cfg = obterConfig();

      botoes.forEach((id) => (document.getElementById(id).disabled = true));
      if (alvo) alvo.textContent = "A gerar...";

      try {
        // Salva o decisor antes de gerar para a IA usar o nome imediatamente
        const decisorAtual = document.getElementById("modal-decisor").value.trim();
        if (currentUser && lead && decisorAtual !== (lead.decisor || "")) {
          await updateDoc(doc(db, "tenants", workspaceId, "leads", leadSelecionadoId), { decisor: decisorAtual });
        }

        const res = await gerarAbordagemLead({
          leadId: leadSelecionadoId,
          tipoOferta,
          totalConcorrentes: lead ? contarConcorrentesMesmoNicho(lead) : 0,
  
          assinaturaCustom: cfg.assinatura,
          instrucaoExtra: cfg.instrucaoIA,
        });
        document.getElementById("modal-mensagem-ia").value = res.data.mensagemIA;
        if (res.data.auditoriaSite?.resumo) {
          document.getElementById("modal-auditoria").textContent = `Diagnóstico: ${res.data.auditoriaSite.resumo}`;
          document.getElementById("modal-auditoria-box").classList.remove("hidden");
        }
        showToast("Script gerado com sucesso!");
      } catch (err) {
        showToast("Erro ao gerar script: " + err.message, "erro");
      } finally {
        botoes.forEach((id) => (document.getElementById(id).disabled = false));
        if (alvo) alvo.textContent = textoOriginal;
      }
    }

    document.getElementById("btn-gerar-ti").onclick = () => gerarScriptPorTipo("ti", "btn-gerar-ti");
    document.getElementById("btn-gerar-site").onclick = () => gerarScriptPorTipo("site", "btn-gerar-site");
    document.getElementById("btn-gerar-ads").onclick = () => gerarScriptPorTipo("ads", "btn-gerar-ads");
    document.getElementById("btn-gerar-cross-ativo").onclick = () => gerarScriptPorTipo("cross_sell_ativo", "btn-gerar-cross-ativo");
    document.getElementById("btn-gerar-followup").onclick = () => gerarScriptPorTipo("followup", "btn-gerar-followup");
    document.getElementById("btn-gerar-ultima").onclick = () => gerarScriptPorTipo("ultima_tentativa", "btn-gerar-ultima");
    document.getElementById("btn-gerar-piloto-pronto").onclick = () => gerarScriptPorTipo("piloto_pronto", "btn-gerar-piloto-pronto");

    // Relatório Técnico de Visita TI
    document.getElementById("btn-gerar-relatorio-ti").onclick = async () => {
      if (!leadSelecionadoId) return;
      const btn = document.getElementById("btn-gerar-relatorio-ti");
      btn.disabled = true;
      btn.textContent = "A gerar relatório...";
      try {
        const res = await gerarRelatorioVisitaTI({
          leadId: leadSelecionadoId,
          resumoServicos: document.getElementById("inv-resumo-servico").value.trim(),
        });
        document.getElementById("modal-relatorio-ti").value = res.data.relatorioTI;
        showToast("Relatório técnico gerado!");
      } catch (err) {
        showToast("Erro: " + err.message, "erro");
      } finally {
        btn.disabled = false;
        btn.textContent = "✦ Gerar Relatório Técnico";
      }
    };

    document.getElementById("btn-enviar-relatorio-wa").onclick = async () => {
      const lead = leadsMap.get(leadSelecionadoId);
      const texto = document.getElementById("modal-relatorio-ti").value.trim();
      if (!lead || !texto) {
        showToast("Gere ou escreva o relatório antes de enviar.", "info");
        return;
      }
      if (lead.naoContatar) return showToast("Contato bloqueado.", "info");
      const foneInput = document.getElementById("modal-telefone-input").value.trim() || lead.telefone || "";
      const digitos = foneInput.replace(/\D/g, "");
      const fone = numeroWhatsAppBR(digitos);
          if (!fone) return showToast("Confira o telefone e o DDD do lead.","erro");
      window.open(`https://wa.me/${fone}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
      if (currentUser) {
        await updateDoc(doc(db, "tenants", workspaceId, "leads", leadSelecionadoId), {
          historico: arrayUnion(`${formatarDataHoraAtual()} • Relatório Técnico Preventivo enviado no WhatsApp`),
          atualizadoEm: serverTimestamp(),
        });
      }
    };

    // Quebra de Objeções
    document.getElementById("btn-quebrar-objecao").onclick = async () => {
      if (!leadSelecionadoId) return;
      const objecao = document.getElementById("input-objecao").value.trim();
      if (!objecao) return;
      const btn = document.getElementById("btn-quebrar-objecao");
      btn.disabled = true;
      btn.textContent = "A gerar...";
      try {
        const res = await quebrarObjecaoLead({ leadId: leadSelecionadoId, objecaoCliente: objecao });
        document.getElementById("modal-respostas-objecao").value = res.data.respostasObjecao;
        showToast("Respostas de objeção geradas!");
      } catch (err) {
        showToast("Erro: " + err.message, "erro");
      } finally {
        btn.disabled = false;
        btn.textContent = "✦ Gerar Respostas";
      }
    };

    function mostrarTarefa(lead) {
      document.getElementById("tarefa-atual").textContent = lead.transbordoPendente ?
        (lead.tarefaComercial || "Responder ao cliente") + " • " + (lead.responsavelComercial || "Equipe comercial") : "";
      for (const id of ["assumir-comercial","concluir-comercial"]) document.getElementById(id).hidden = !lead.transbordoPendente;
    }
    for (const id of ["assumir-comercial","concluir-comercial","entregue-comercial"]) {
      document.getElementById(id).onclick = async event => {
        const btn = event.currentTarget;
        const lead = leadsMap.get(leadSelecionadoId);
        if (!lead || !currentUser) return;
        const oferta = lead.ultimaAbordagem?.oferta || lead.ofertaSugerida || "Sem oferta registrada";
        if (id === "entregue-comercial" && !confirm("Confirmar a entrega de material referente a " + oferta + "?")) return;
        const dados = id === "assumir-comercial" ? { responsavelComercial:currentUser.displayName || currentUser.email, iaAutoAtiva:false, iaFallbackToken:null } :
          id === "concluir-comercial" ? { transbordoPendente:false } : { materialEnviadoEm:serverTimestamp(), materialOferta:oferta, ofertasEntregues:arrayUnion(oferta) };
        btn.disabled = true;
        try {
          await updateDoc(doc(db,"tenants",workspaceId,"leads",lead.id),dados);
          await relerBase(workspaceId);
          if (lead.id === leadSelecionadoId) mostrarTarefa({...lead,...dados});
          showToast("Registro atualizado.");
        } catch (err) { showToast(err.message,"erro"); }
        finally { btn.disabled = false; }
      };
    }
    function mostrarEtapaPiloto(lead) {
      mostrarTarefa(lead);
      const etapa = lead.pilotoPublicadoUrl ? (lead.pilotoEnviadoEm ? "Enviado" : "Publicado") :
        (lead.htmlPiloto ? "Gerado" : "A preparar");
      document.getElementById("piloto-etapa").textContent = "Etapa atual: " + etapa;
      document.getElementById("piloto-confirmar").disabled = !lead.pilotoPublicadoUrl || Boolean(lead.pilotoEnviadoEm);
    }
    const registrarEtapaPiloto = httpsCallable(functions, "registrarEtapaPiloto");
    async function salvarEtapaPiloto(etapa, botao) {
      const leadId = leadSelecionadoId;
      const endereco = document.getElementById("modal-url-piloto").value.trim();
      if (etapa === "enviado" && !window.confirm("Você já enviou este endereço ao cliente? " + endereco)) return;
      botao.disabled = true;
      try {
        const res = await registrarEtapaPiloto({ leadId, etapa, endereco });
        if (leadSelecionadoId !== leadId) return;
        const lead = leadsMap.get(leadId);
        if (!lead) return;
        if (lead.pilotoPublicadoUrl !== res.data.url) lead.pilotoEnviadoEm = null;
        lead.pilotoPublicadoUrl = res.data.url;
        if (etapa === "enviado") lead.pilotoEnviadoEm = true;
        document.getElementById("modal-url-piloto").value = res.data.url;
        mostrarEtapaPiloto(lead);
        showToast(etapa === "enviado" ? "Envio registrado." : "Publicação registrada.");
      } catch (err) { showToast(err.message, "erro"); }
      finally {
        botao.disabled = false;
        const atual = leadsMap.get(leadSelecionadoId);
        if (atual) mostrarEtapaPiloto(atual);
      }
    }
    document.getElementById("piloto-publicar").onclick = e => salvarEtapaPiloto("publicado", e.currentTarget);
    document.getElementById("piloto-confirmar").onclick = e => salvarEtapaPiloto("enviado", e.currentTarget);

    // Gerador de HTML da Landing Page Piloto
    document.getElementById("btn-gerar-html-piloto").onclick = async () => {
      if (!leadSelecionadoId) return;
      const btn = document.getElementById("btn-gerar-html-piloto");
      btn.disabled = true;
      btn.textContent = "⚡ A construir site piloto...";
      try {
        const leadId = leadSelecionadoId;
        const res = await gerarLandingPagePiloto({ leadId });
        if (leadId !== leadSelecionadoId) return;
        const lead = leadsMap.get(leadSelecionadoId);
        if (lead) { lead.htmlPiloto = res.data.htmlPiloto; mostrarEtapaPiloto(lead); }
        document.getElementById("acoes-html-piloto").classList.remove("hidden");
        showToast("Landing Page Piloto gerada!");
      } catch (err) {
        showToast("Erro ao gerar página piloto: " + err.message, "erro");
      } finally {
        btn.disabled = false;
        btn.textContent = "⚡ Gerar Página Piloto";
      }
    };

    document.getElementById("btn-preview-piloto").onclick = () => {
      const lead = leadsMap.get(leadSelecionadoId);
      if (!lead?.htmlPiloto) return;
      const janela = window.open("about:blank", "_blank");
      if (!janela) return showToast("Permita abrir a janela para visualizar a prévia.", "erro");
      janela.opener = null;
      janela.document.title = "Prévia do site piloto";
      const quadro = janela.document.createElement("iframe");
      quadro.setAttribute("sandbox", "");
      quadro.title = "Site piloto";
      quadro.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
      quadro.srcdoc = lead.htmlPiloto;
      janela.document.body.appendChild(quadro);
    };

    document.getElementById("btn-baixar-piloto").onclick = () => {
      const lead = leadsMap.get(leadSelecionadoId);
      if (!lead?.htmlPiloto) return;
      const blob = new Blob([lead.htmlPiloto], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `piloto-${(lead.nome || "site").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.html`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Arquivo index.html baixado!");
    };

    // Briefing & Proposta Comercial
    document.getElementById("btn-gerar-briefing").onclick = async () => {
      if (!leadSelecionadoId) return;
      const btn = document.getElementById("btn-gerar-briefing");
      btn.disabled = true;
      btn.textContent = "A gerar...";
      try {
        const res = await gerarBriefingPiloto({ leadId: leadSelecionadoId });
        document.getElementById("modal-briefing").value = res.data.briefingPiloto;
        showToast("Briefing gerado!");
      } catch (err) {
        showToast("Erro: " + err.message, "erro");
      } finally {
        btn.disabled = false;
        btn.textContent = "✦ Gerar Briefing";
      }
    };

    document.getElementById("btn-gerar-proposta").onclick = async () => {
      if (!leadSelecionadoId) return;
      const btn = document.getElementById("btn-gerar-proposta");
      btn.disabled = true;
      btn.textContent = "A gerar...";
      try {
        const res = await gerarPropostaComercial({
          leadId: leadSelecionadoId,
          valorProposta: Number(document.getElementById("modal-valor").value || 0),
          modeloProposta: document.getElementById("select-modelo-proposta").value,
        });
        document.getElementById("modal-proposta").value = res.data.propostaComercial;
        showToast("Proposta comercial gerada!");
      } catch (err) {
        showToast("Erro: " + err.message, "erro");
      } finally {
        btn.disabled = false;
        btn.textContent = "✦ Gerar Proposta";
      }
    };

    document.getElementById("btn-copiar-briefing").onclick = async () => {
      await navigator.clipboard.writeText(document.getElementById("modal-briefing").value || "");
      showToast("Briefing copiado!");
    };
    document.getElementById("btn-copiar-proposta").onclick = async () => {
      await navigator.clipboard.writeText(document.getElementById("modal-proposta").value || "");
      showToast("Proposta copiada!");
    };

    // Timeline Manual
    document.getElementById("btn-add-historico").onclick = async () => {
      if (!leadSelecionadoId || !currentUser) return;
      const input = document.getElementById("modal-nova-nota");
      const texto = input.value.trim();
      if (!texto) return;
      const entrada = `${formatarDataHoraAtual()} • ${texto}`;
      await updateDoc(doc(db, "tenants", workspaceId, "leads", leadSelecionadoId), {
        historico: arrayUnion(entrada),
        atualizadoEm: serverTimestamp(),
      });
      input.value = "";
      const lead = leadsMap.get(leadSelecionadoId);
      if (lead) {
        lead.historico = [...(lead.historico || []), entrada];
        renderizarTimeline(lead);
      }
      showToast("Nota adicionada ao histórico!");
    };

    // Excluir Lead
    document.getElementById("btn-excluir-lead").onclick = async () => {
      if (!leadSelecionadoId || !currentUser) return;
      const btn = document.getElementById("btn-excluir-lead");
      if (!confirmarExclusaoPendente) {
        confirmarExclusaoPendente = true;
        btn.textContent = "Confirmar Exclusão?";
        return;
      }
      await deleteDoc(doc(db, "tenants", workspaceId, "leads", leadSelecionadoId));
      selecionadosSet.delete(leadSelecionadoId);
      document.getElementById("drawer-backdrop").classList.add("hidden");
      showToast("Lead excluído do CRM.");
    };

    function abrirEnriquecimentoLead(id) {
      const lead = leadsMap.get(id);
      if (!lead || !workspaceId) return;
      const agencia = workspaceId, sessao = currentUser;
      const ficha = modeloLead(lead);
      const dialog = document.getElementById("enriquecer-lead-dialog");
      const form = dialog.querySelector("form");
      const erro = document.getElementById("enriquecer-lead-erro");
      const inicial = {
        nome: ficha.precisaEnriquecimento ? "" : ficha.nome,
        categoria: ficha.nicho, cidade: ficha.cidade, website: lead.website || "", statusSite: ficha.site.status,
      };
      const campos = Object.fromEntries(Object.keys(inicial).map(chave => [chave, document.getElementById("enriquecer-" + chave)]));
      campos.statusSite.replaceChildren(...Object.entries(STATUS_SITE).map(([chave, texto]) => new Option(texto, chave)));
      for (const [chave, valor] of Object.entries(inicial)) campos[chave].value = valor;
      document.getElementById("enriquecer-lead-telefone").textContent = ficha.telefone;
      erro.textContent = "";
      let salvando = false;
      dialog.oncancel = event => { if (salvando) event.preventDefault(); };
      form.onsubmit = async event => {
        event.preventDefault();
        if (salvando || sessao !== currentUser || agencia !== workspaceId) return;
        erro.textContent = "";
        const valores = Object.fromEntries(Object.entries(campos).map(([chave, campo]) => [chave, campo.value.trim()]));
        if (valores.nome && !nomeEnriquecido(valores)) {
          erro.textContent = "Informe um nome que identifique o contato ou a empresa.";
          campos.nome.focus();
          return;
        }
        const mudouURL = valores.website !== inicial.website.trim();
        if (mudouURL && valores.website && !urlLead(valores.website)) {
          erro.textContent = "Informe um endereço web válido, como https://empresa.com.br.";
          campos.website.focus();
          return;
        }
        const dados = {};
        for (const chave of ["nome", "categoria", "cidade"]) {
          if (valores[chave] !== inicial[chave]) dados[chave] = valores[chave];
        }
        if (mudouURL) dados.website = valores.website ? urlLead(valores.website) : null;
        let novoStatus = valores.statusSite;
        if (mudouURL && novoStatus === "a_verificar" && dados.website &&
            siteDoLead({ website: dados.website }).status === "com_site") novoStatus = "com_site";
        Object.assign(dados, alteracaoStatusSite(lead, novoStatus));
        const chaves = Object.keys(dados);
        if (!chaves.length) { dialog.close(); return; }
        const botoes = Array.from(form.querySelectorAll("button"));
        const controles = [...Object.values(campos), ...botoes];
        salvando = true;
        controles.forEach(campo => { campo.disabled = true; });
        try {
          const ref = doc(db, "tenants", agencia, "leads", id);
          await runTransaction(db, async tx => {
            const atual = (await tx.get(ref)).data();
            if (!atual) throw Error("O lead não está mais disponível.");
            if (chaves.some(chave => (atual[chave] ?? "") !== (lead[chave] ?? ""))) {
              throw Error("Este cadastro mudou. Feche e reabra a edição para revisar os dados atuais.");
            }
            tx.update(ref, { ...dados, atualizadoEm: serverTimestamp(),
              historico: arrayUnion(formatarDataHoraAtual() + " • Cadastro complementado") });
          });
          dialog.close();
          if (sessao === currentUser && agencia === workspaceId) {
            await relerBase(agencia).catch(() => {});
            showToast("Cadastro atualizado.");
          }
        } catch (err) { erro.textContent = err.message; }
        finally {
          salvando = false;
          controles.forEach(campo => { campo.disabled = false; });
        }
      };
      dialog.showModal();
      campos.nome.focus();
    }

    function alteracaoStatusSite(lead, statusSite) {
      if (!lead || siteDoLead(lead).status === statusSite) return {};
      return { statusSite, siteDeclarado: null, siteDeclaradoEm: null };
    }

    function coletarDadosDrawer() {
      const tagsRaw = document.getElementById("modal-tags").value.trim();
      const tags = tagsRaw
        ? tagsRaw.split(",").map((t) => t.trim()).filter(Boolean).map((t) => (t.startsWith("#") ? t : `#${t}`))
        : [];

      const lead = leadsMap.get(leadSelecionadoId);
      const valor = Number(document.getElementById("modal-valor").value);
      const dataRetorno = document.getElementById("modal-data-retorno").value;
      const horaRetorno = document.getElementById("modal-hora-retorno").value;
      if (Boolean(dataRetorno) !== Boolean(horaRetorno) &&
          (dataRetorno !== (lead?.dataRetorno || "") || horaRetorno !== (lead?.horaRetorno || ""))) {
        showToast("Preencha a data e a hora do retorno juntas.", "info");
        return null;
      }
      return {
        nome: document.getElementById("modal-nome-editar").value.trim(),
        categoria: document.getElementById("modal-nicho-editar").value.trim(),
        cidade: document.getElementById("modal-cidade-editar").value.trim(),
        ...alteracaoStatusSite(leadsMap.get(leadSelecionadoId), document.getElementById("modal-status-site").value),
        servicoInteresse: document.getElementById("modal-servico-interesse").value.trim(),
        horaRetorno: document.getElementById("modal-data-retorno").value ? document.getElementById("modal-hora-retorno").value : "",
        telefone: document.getElementById("modal-telefone-input").value.trim(),
        decisor: document.getElementById("modal-decisor").value.trim(),
        bairro: document.getElementById("modal-bairro").value.trim(),
        tags,
        website: document.getElementById("modal-site-input").value.trim() || null,

        mensagemIA: document.getElementById("modal-mensagem-ia").value.trim(),
        briefingPiloto: document.getElementById("modal-briefing").value.trim(),
        propostaComercial: document.getElementById("modal-proposta").value.trim(),
        relatorioTI: document.getElementById("modal-relatorio-ti").value.trim(),
        ...(lead?.statusFunil === "fechado" && lead.contrato ? {} : {
          valorEstimado: Number.isFinite(valor) && valor >= 0 ? valor : 0,
          tipoReceita: document.getElementById("modal-tipo-receita").value,
        }),
        canalPreferido:document.getElementById("pref-canal").value,
        horarioPreferido:document.getElementById("pref-hora").value.trim(),
        fasePainel:document.getElementById("fase-painel").value,
        entregasFeitas:Array.from(document.querySelectorAll("#entrega-checklist input:checked"),el=>el.value),
        acaoPlanejada:document.getElementById("modal-acao-comercial").value.trim(),
        dataRetorno: document.getElementById("modal-data-retorno").value || "",
        inventarioTI: {
          pcs: document.getElementById("inv-pcs").value.trim(),
          rede: document.getElementById("inv-rede").value.trim(),
          impressoras: document.getElementById("inv-impressoras").value.trim(),
          proximaPreventiva: document.getElementById("inv-proxima-preventiva").value || "",
          sistema: document.getElementById("inv-sistema").value.trim(),
        },
        atualizadoEm: serverTimestamp(),
      };
    }

    // Guardar Alterações no Drawer
    document.getElementById("btn-salvar-notas").onclick = async () => {
      if (!leadSelecionadoId || !currentUser) return;
      const updates = coletarDadosDrawer();
      if (!updates) return;
      try {
        await updateDoc(doc(db, "tenants", workspaceId, "leads", leadSelecionadoId), updates);
        showToast("Alterações salvas!");
      } catch (err) { showToast(err.message, "erro"); }
    };

    // Chamar no WhatsApp
    document.getElementById("btn-whatsapp").onclick = async () => {
      const lead = leadsMap.get(leadSelecionadoId);
      if (!lead || !currentUser) return;
      if (lead.naoContatar) return showToast("Contato bloqueado.", "info");
      const updates = coletarDadosDrawer();
      if (!updates) return;
      const digitos = (updates.telefone || lead.telefone || "").replace(/\D/g, "");
      const fone = numeroWhatsAppBR(digitos);
          if (!fone) return showToast("Confira o telefone e o DDD do lead.","erro");
      const texto = updates.mensagemIA;
      const url = `https://wa.me/${fone}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
      window.open(url, "_blank", "noopener");

      if (modeloLead(lead).etapa === "novo") updates.statusFunil = "contatado";
      updates.ultimoContatoEm = serverTimestamp();
      updates.historico = arrayUnion(`${formatarDataHoraAtual()} • Mensagem enviada via WhatsApp`);
      await updateDoc(doc(db, "tenants", workspaceId, "leads", leadSelecionadoId), updates);
      document.getElementById("drawer-backdrop").classList.add("hidden");
      showToast("WhatsApp aberto e interação registrada!");
    };

    async function dispararLeadAtualViaEvolution(botaoId) {
      const lead = leadsMap.get(leadSelecionadoId);
      if (!lead || !currentUser) return;
      const updates = coletarDadosDrawer();
      if (!updates) return;
      if (!updates.mensagemIA) {
        showToast("Gere ou escreva uma mensagem antes de enviar.", "erro");
        return;
      }
      const btn = document.getElementById(botaoId);
      const txtOrig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "A enviar...";
      try {
        await updateDoc(doc(db, "tenants", workspaceId, "leads", leadSelecionadoId), updates);
        await enviarWhatsappEvolution({
          leadId: leadSelecionadoId,
          mensagem: updates.mensagemIA,
        });
        document.getElementById("drawer-backdrop").classList.add("hidden");
        showToast("Mensagem enviada automaticamente via Evolution API!");
      } catch (err) {
        showToast("Erro Evolution API: " + err.message, "erro");
      } finally {
        btn.disabled = false;
        btn.textContent = txtOrig;
      }
    }

    document.getElementById("btn-enviar-evo-drawer").onclick = () => dispararLeadAtualViaEvolution("btn-enviar-evo-drawer");
    document.getElementById("btn-enviar-api-footer").onclick = () => dispararLeadAtualViaEvolution("btn-enviar-api-footer");

    // ========================================================================
    // INBOX WHATSAPP UNIFICADO (TEMPO REAL NO CRM)
    // ========================================================================
    let chatAtivoLeadId = null;
    const alteracoesIA = new Set();
    const definirEstadoIALead = httpsCallable(functions, "definirEstadoIALead");
    const errosSugestaoInbox = new Map();
    const errosEnvioInbox = new Map();

    function alertaInbox(id, mensagem) {
      const alerta = document.getElementById(id);
      alerta.textContent = mensagem;
      alerta.classList.toggle("hidden", !mensagem);
    }

    function limparContextoInbox() {
      for (const id of ["inbox-contexto", "inbox-chat-header", "inbox-input-bar"]) {
        document.getElementById(id).classList.add("hidden");
      }
      const area = document.getElementById("inbox-mensagens-area");
      area.textContent = "Selecione uma conversa.";
      delete area.dataset.chat;
      delete area.dataset.render;
      document.getElementById("inbox-texto-envio").value = "";
      document.getElementById("inbox-texto-envio").disabled = false;
      document.getElementById("btn-inbox-enviar").disabled = false;
      alertaInbox("inbox-alerta-ia", "");
      alertaInbox("inbox-alerta-envio", "");
    }
    let filtroChatInbox = "todos";

    document.querySelectorAll(".cfilter-btn").forEach((btn) => {
      btn.onclick = () => {
        filtroChatInbox = btn.dataset.cfilter;
        document.querySelectorAll(".cfilter-btn").forEach((b) => {
          const ativo = b.dataset.cfilter === filtroChatInbox;
          b.className = ativo
            ? "cfilter-btn flex-1 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 font-semibold"
            : "cfilter-btn flex-1 py-1 rounded-lg bg-slate-900 text-slate-400 hover:text-white";
        });
        renderizarInboxWhatsApp();
      };
    });

    document.getElementById("chat-busca-input").oninput = renderizarInboxWhatsApp;

    document.getElementById("btn-sync-chats-evo").onclick = async () => {
      const btn = document.getElementById("btn-sync-chats-evo");
      btn.disabled = true;
      btn.textContent = "A sincronizar...";
      try {
        const res = await sincronizarChatsEvolution();
        showToast(`Sincronização concluída: +${res.data.importados || 0} conversa(s) importada(s)!`);
      } catch (err) {
        showToast(err.message, "erro");
      } finally {
        btn.disabled = false;
        btn.textContent = "↻ Sincronizar";
      }
    };

    function renderizarInboxWhatsApp() {
      const listaEl = document.getElementById("inbox-lista-conversas");
      if (!listaEl) return;

      const busca = (document.getElementById("chat-busca-input")?.value || "").toLowerCase().trim();
      let totalNaoLidas = 0;

      const conversas = Array.from(leadsMap.values())
        .filter((l) => {
          const nl = Number(l.naoLidas || 0);
          if (nl > 0) totalNaoLidas += nl;
          const temChat = (Array.isArray(l.chatMensagens) && l.chatMensagens.length > 0) || Boolean(l.mensagemIA) || Boolean(l.ultimaRespostaCliente) || (l.statusFunil && l.statusFunil !== "novo");
          if (!temChat) return false;
          if (filtroChatInbox === "naolidos" && nl === 0) return false;
          if (filtroChatInbox === "quentes" && !l.transbordoPendente) return false;
          if (busca && !`${l.nome} ${l.telefone} ${l.categoria || ""}`.toLowerCase().includes(busca)) return false;
          return true;
        })
        .sort((a, b) => {
          const tA = a.ultimaInteracaoEm?.toMillis ? a.ultimaInteracaoEm.toMillis() : (a.atualizadoEm?.toMillis ? a.atualizadoEm.toMillis() : 0);
          const tB = b.ultimaInteracaoEm?.toMillis ? b.ultimaInteracaoEm.toMillis() : (b.atualizadoEm?.toMillis ? b.atualizadoEm.toMillis() : 0);
          return tB - tA;
        });

      const badgeNav = document.getElementById("nav-badge-naolidas");
      if (badgeNav) {
        badgeNav.textContent = totalNaoLidas;
        badgeNav.classList.toggle("hidden", totalNaoLidas === 0);
      }

      if (conversas.length === 0) {
        listaEl.innerHTML = `<div class="p-6 text-center text-xs text-slate-500">Nenhuma conversa encontrada neste filtro.</div>`;
      } else {
        listaEl.innerHTML = conversas.map((l) => {
          const ativo = l.id === chatAtivoLeadId;
          const nl = Number(l.naoLidas || 0);
          const msgs = Array.isArray(l.chatMensagens) ? l.chatMensagens : [];
          const ultima = msgs.length > 0 ? msgs[msgs.length - 1].texto : (l.ultimaRespostaCliente || l.mensagemIA || "");
          return `
            <div data-chat-id="${escaparHtml(l.id)}" class="p-3.5 cursor-pointer transition ${ativo ? "bg-slate-800/90 border-l-2 border-emerald-400" : "hover:bg-slate-900"}">
              <div class="flex items-center justify-between gap-2">
                <strong class="text-xs text-white truncate">${escaparHtml(modeloLead(l).nome)}</strong>
                ${nl > 0 ? `<span class="px-1.5 py-0.5 rounded-full bg-emerald-500 text-slate-950 font-bold text-[10px]">${escaparHtml(nl)}</span>` : ""}
              </div>
              <div class="flex items-center justify-between text-[10px] text-slate-400 mt-0.5">
                <span>${escaparHtml(l.telefone || "")}</span>
                <span>IA: ${escaparHtml(estadoIA(l))}</span>
              </div>
              <p class="text-[11px] text-slate-400 truncate mt-1">${escaparHtml(ultima)}</p>
            </div>
          `;
        }).join("");
      }

      listaEl.querySelectorAll("[data-chat-id]").forEach(btn => { btn.onclick = () => window.selecionarChatInbox(btn.dataset.chatId); });
      if (chatAtivoLeadId && leadsMap.has(chatAtivoLeadId)) renderizarJanelaChatAtiva(leadsMap.get(chatAtivoLeadId));
      else if (chatAtivoLeadId) {
        chatAtivoLeadId = null;
        limparContextoInbox();
      }
    }

    window.selecionarChatInbox = async (leadId) => {
      if (chatAtivoLeadId !== leadId) limparContextoInbox();
      chatAtivoLeadId = leadId;
      renderizarInboxWhatsApp();
      const lead = leadsMap.get(leadId);
      if (!lead) return;

      if (Number(lead.naoLidas || 0) > 0 && currentUser) {
        await updateDoc(doc(db, "tenants", workspaceId, "leads", leadId), { naoLidas: 0 }).catch(() => {});
      }
      renderizarInboxWhatsApp();
    };

    function sincronizarControleIA(lead, controleId, rotuloId) {
      const controle = document.getElementById(controleId);
      const rotulo = document.getElementById(rotuloId);
      const estado = estadoIA(lead);
      const chave = workspaceId + ":" + lead.id;
      controle.checked = estado === "Ativa";
      controle.disabled = iaBloqueada(lead) || alteracoesIA.has(chave);
      rotulo.textContent = estado;
      controle.onchange = async () => {
        if (!currentUser || iaBloqueada(lead) || alteracoesIA.has(chave)) return;
        const sessao = currentUser, agencia = workspaceId, ativa = controle.checked;
        alteracoesIA.add(chave);
        controle.checked = estado === "Ativa";
        controle.disabled = true;
        try {
          await definirEstadoIALead({ leadId: lead.id, ativa });
          errosSugestaoInbox.delete(lead.id);
          if (sessao === currentUser && agencia === workspaceId) await relerBase(agencia);
        } catch (err) { showToast(err.message, "erro"); }
        finally {
          alteracoesIA.delete(chave);
          if (sessao === currentUser && agencia === workspaceId) renderizarTudo();
        }
      };
    }

    function renderizarJanelaChatAtiva(lead) {
      document.getElementById("inbox-chat-header").classList.remove("hidden");
      document.getElementById("inbox-input-bar").classList.remove("hidden");

      const ficha = modeloLead(lead);
      document.getElementById("inbox-lead-nome").textContent = ficha.nome + (ficha.precisaEnriquecimento ? " · Enriquecer cadastro" : "");
      document.getElementById("inbox-lead-etapa").textContent = ETAPAS_LEAD[ficha.etapa] + " · IA: " + ficha.ia;
      document.getElementById("inbox-lead-info").textContent =
        [ficha.telefone, ficha.nicho, ficha.cidade, ficha.servico].filter(Boolean).join(" · ");

      document.getElementById("inbox-contexto").classList.remove("hidden");
      const contexto = {
        telefone: ficha.telefone || "Não informado",
        local: [ficha.nicho, ficha.cidade].filter(Boolean).join(" · ") || "A confirmar",
        site: [STATUS_SITE[ficha.site.status], ficha.site.url].filter(Boolean).join(" · "),
        servico: ficha.servico || "A definir",
        etapa: ETAPAS_LEAD[ficha.etapa],
        retorno: textoRetorno(lead),
      };
      for (const [campo, valor] of Object.entries(contexto)) {
        document.getElementById("inbox-contexto-" + campo).textContent = valor;
      }
      sincronizarControleIA(lead, "inbox-toggle-ia", "inbox-estado-ia");
      alertaInbox("inbox-alerta-ia", errosSugestaoInbox.get(lead.id) || (ficha.ia === "Erro/Falha"
        ? lead.tarefaComercial || "A IA falhou. Responda manualmente ou reative a IA quando estiver pronta." : ""));
      alertaInbox("inbox-alerta-envio", errosEnvioInbox.get(lead.id) || "");

      const enriquecer = document.getElementById("inbox-enriquecer-lead");
      enriquecer.hidden = !ficha.precisaEnriquecimento;
      enriquecer.onclick = () => abrirEnriquecimentoLead(lead.id);
      document.getElementById("inbox-definir-retorno").onclick = () => abrirRetorno([lead.id], lead);
      document.getElementById("btn-inbox-abrir-ficha").onclick = () => abrirModal(lead.id);
      const sugerir = document.getElementById("btn-inbox-gerar-ia");
      sugerir.onclick = async () => {
        if (sugerir.disabled) return;
        const inp = document.getElementById("inbox-texto-envio");
        const sessao = currentUser, agencia = workspaceId, rascunho = inp.value;
        sugerir.disabled = true;
        errosSugestaoInbox.delete(lead.id);
        alertaInbox("inbox-alerta-ia", "");
        try {
          const res = await gerarAbordagemLead({ leadId: lead.id, tipoOferta: "auto" });
          const texto = res.data?.mensagemIA?.trim();
          if (!texto) throw Error("A IA não retornou uma mensagem válida.");
          if (sessao === currentUser && agencia === workspaceId && chatAtivoLeadId === lead.id && inp.value === rascunho) inp.value = texto;
        } catch {
          if (sessao === currentUser && agencia === workspaceId) {
            errosSugestaoInbox.set(lead.id, "A IA não gerou uma sugestão válida. Você pode responder manualmente.");
            if (chatAtivoLeadId === lead.id) alertaInbox("inbox-alerta-ia", errosSugestaoInbox.get(lead.id));
          }
        } finally { sugerir.disabled = false; }
      };

      const area = document.getElementById("inbox-mensagens-area");
      const msgs = mensagensDaConversa(lead.chatMensagens);
      const pertoDoFim = area.scrollHeight - area.clientHeight - area.scrollTop < 80;
      const html = msgs.map(m => {
        const [origem, rotulo] = origemMensagem(m);
        return `<article class="dr-balao" data-origem="${origem}"><small>${rotulo}</small>
          <p>${escaparHtml(m.texto)}</p><small>${escaparHtml(m.dataHora || "")}</small></article>`;
      }).join("") || '<p class="m-auto text-xs text-slate-400">Nenhuma mensagem registrada neste chat.</p>';
      if (area.dataset.chat !== lead.id || area.dataset.render !== html) {
        const mudouChat = area.dataset.chat !== lead.id;
        const posicao = area.scrollTop;
        area.innerHTML = html;
        area.dataset.chat = lead.id;
        area.dataset.render = html;
        area.scrollTop = mudouChat || pertoDoFim ? area.scrollHeight : posicao;
      }
    }

    async function enviarMensagemPeloInbox() {
      if (!chatAtivoLeadId || !currentUser) return;
      const leadId = chatAtivoLeadId, sessao = currentUser, agencia = workspaceId;
      const inp = document.getElementById("inbox-texto-envio");
      const texto = inp.value.trim();
      const btn = document.getElementById("btn-inbox-enviar");
      if (!texto || btn.disabled) return;
      btn.disabled = true;
      inp.disabled = true;
      errosEnvioInbox.delete(leadId);
      alertaInbox("inbox-alerta-envio", "");
      try {
        const { data } = await enviarWhatsappEvolution({ leadId, mensagem: texto });
        if (data?.aviso && sessao === currentUser && agencia === workspaceId) {
          errosEnvioInbox.set(leadId, data.aviso);
          if (chatAtivoLeadId === leadId) alertaInbox("inbox-alerta-envio", data.aviso);
        }
        if (sessao === currentUser && agencia === workspaceId && chatAtivoLeadId === leadId) inp.value = "";
        if (agencia === workspaceId && sessao === currentUser) await relerBase(agencia).catch(() => {});
      } catch (err) {
        if (sessao === currentUser && agencia === workspaceId) {
          errosEnvioInbox.set(leadId, err.message);
          if (chatAtivoLeadId === leadId) alertaInbox("inbox-alerta-envio", err.message);
        }
      } finally {
        if (sessao === currentUser && agencia === workspaceId && chatAtivoLeadId === leadId) {
          btn.disabled = false;
          inp.disabled = false;
          inp.focus();
        }
      }
    }

    document.getElementById("btn-inbox-enviar").onclick = enviarMensagemPeloInbox;
    document.getElementById("inbox-texto-envio").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        enviarMensagemPeloInbox();
      }
    });
  
