import { createDb } from "./d1-store.js";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...headers,
    },
  });

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function limparTelefone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

function getEvolutionConfig(env, body = {}) {
  const baseUrl = String(env.EVOLUTION_URL || "https://evo.drsistemas.net.br").replace(/\/+$/, "");
  const instanceName = String(body.instance || env.EVOLUTION_INSTANCE || "dr_sistemas_local").trim();
  const apiKey = String(env.EVOLUTION_API_KEY || "DR_SISTEMAS_SECRET_2026").trim();
  return {
    baseUrl,
    instanceName,
    instanceEncoded: encodeURIComponent(instanceName),
    apiKey,
  };
}

async function evoRequest(env, path, { method = "GET", payload, body } = {}) {
  const cfg = getEvolutionConfig(env, body);
  const url = `${cfg.baseUrl}${path.replace("{instance}", cfg.instanceEncoded)}`;
  const headers = {
    apikey: cfg.apiKey,
  };
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const resp = await fetch(url, {
    method,
    headers,
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });

  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, instance: cfg.instanceName, data };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const rota = url.pathname;

    if (!rota.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    if (request.method !== "POST") return json({ error: "Use POST" }, 405);
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return json({ error: "Envie JSON" }, 415);
    }

    const body = await request.json().catch(() => ({}));
    const db = createDb(env.DB);

    if (rota === "/api/webhook") {
      if (env.WEBHOOK_SECRET && url.searchParams.get("token") !== env.WEBHOOK_SECRET) {
        return json({ error: "Webhook não autorizado" }, 401);
      }
      await db.collection("webhooks_evolution").doc().set({
        recebidoEm: Date.now(),
        query: Object.fromEntries(url.searchParams),
        payload: body,
      });
      return json({ ok: true });
    }

    const cookieHeader = request.headers.get("Cookie") || "";
    const sid = cookieHeader.match(/(?:^|;\s*)drsid=([a-f0-9]{64})(?:;|$)/)?.[1] || "";
    const conta = sid
      ? await env.DB.prepare(
          "SELECT a.email, a.uid FROM accounts a JOIN sessions s ON s.email = a.email WHERE s.token = ? AND s.expires > ?"
        )
          .bind(await sha256Hex(sid), Date.now())
          .first()
      : null;

    if (rota === "/api/session") return json(conta || null);

    if (rota === "/api/logout") {
      if (sid) {
        await env.DB.prepare("DELETE FROM sessions WHERE token = ?")
          .bind(await sha256Hex(sid))
          .run();
      }
      return json(true, 200, {
        "Set-Cookie": "drsid=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0",
      });
    }

    if (rota === "/api/login") {
      const email = String(body.email || "").trim().toLowerCase();
      const senha = String(body.senha || "");
      if (!email || !senha) return json({ error: "Informe e-mail e senha." }, 400);

      const contaDb = await env.DB.prepare("SELECT email, uid, salt, hash FROM accounts WHERE email = ?")
        .bind(email)
        .first();
      if (!contaDb) return json({ error: "E-mail ou senha incorretos." }, 401);

      if (contaDb.salt && contaDb.hash) {
        const h1 = await sha256Hex(`${contaDb.salt}${senha}`);
        const h2 = await sha256Hex(`${senha}${contaDb.salt}`);
        if (contaDb.hash !== h1 && contaDb.hash !== h2) {
          return json({ error: "E-mail ou senha incorretos." }, 401);
        }
      }

      const token = randomHex(32);
      const expires = Date.now() + 43200000;
      await env.DB.prepare("DELETE FROM sessions WHERE expires <= ?").bind(Date.now()).run();
      await env.DB.prepare("INSERT INTO sessions (token, email, expires) VALUES (?, ?, ?)")
        .bind(await sha256Hex(token), contaDb.email, expires)
        .run();

      return json({ uid: contaDb.uid, email: contaDb.email }, 200, {
        "Set-Cookie": `drsid=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200`,
      });
    }

    if (!conta) return json({ error: "Entre novamente." }, 401);

    // Status da instância Evolution
    if (rota === "/api/rpc/statusEvolution" || rota === "/api/evolution/status") {
      const res = await evoRequest(env, "/instance/connectionState/{instance}", {
        method: "GET",
        body,
      });
      return json(
        { status: res.status, instance: res.instance, data: res.data },
        res.ok ? 200 : res.status
      );
    }

    // Conectar / QR Code da instância Evolution
    if (rota === "/api/rpc/conectarEvolution" || rota === "/api/evolution/connect") {
      const res = await evoRequest(env, "/instance/connect/{instance}", {
        method: "GET",
        body,
      });
      return json(
        { status: res.status, instance: res.instance, data: res.data },
        res.ok ? 200 : res.status
      );
    }

    // Desconectar instância Evolution
    if (rota === "/api/rpc/desconectarEvolution" || rota === "/api/evolution/logout") {
      const res = await evoRequest(env, "/instance/logout/{instance}", {
        method: "DELETE",
        body,
      });
      return json(
        { status: res.status, instance: res.instance, data: res.data },
        res.ok ? 200 : res.status
      );
    }

    // Verificar número no WhatsApp
    if (rota === "/api/rpc/verificarNumero" || rota === "/api/evolution/check-number") {
      const listaBruta = Array.isArray(body.numbers) ? body.numbers : [body.number || body.telefone];
      const numbers = listaBruta.map(limparTelefone).filter(Boolean);
      if (!numbers.length) {
        return json({ error: "Informe ao menos um número de telefone." }, 400);
      }

      const res = await evoRequest(env, "/chat/whatsappNumbers/{instance}", {
        method: "POST",
        body,
        payload: { numbers },
      });
      return json(
        { status: res.status, instance: res.instance, data: res.data },
        res.ok ? 200 : res.status
      );
    }

    // Enviar mensagem de texto
    if (
      rota === "/api/rpc/enviarMensagem" ||
      rota === "/api/rpc/enviarTexto" ||
      rota === "/api/evolution/send-text"
    ) {
      const number = limparTelefone(body.number || body.telefone || body.remoteJid);
      const text = String(body.text || body.mensagem || body.texto || "").trim();
      if (!number) return json({ error: "Telefone/número inválido." }, 400);
      if (!text) return json({ error: "Informe o texto da mensagem." }, 400);

      const payload = { number, text };
      if (body.delay != null) payload.delay = Number(body.delay) || 0;
      if (body.linkPreview != null) payload.linkPreview = Boolean(body.linkPreview);

      const res = await evoRequest(env, "/message/sendText/{instance}", {
        method: "POST",
        body,
        payload,
      });

      if (body.leadId) {
        const leadRef = db.collection("leads").doc(String(body.leadId));
        const leadSnap = await leadRef.get();
        if (leadSnap.exists) {
          await leadRef.update({
            ultimaMensagemEm: Date.now(),
            ultimaMensagemTexto: text,
            ultimoStatusEnvio: res.ok ? "enviado" : "erro",
          });
        }
      }

      return json(
        {
          ok: res.ok,
          status: res.status,
          instance: res.instance,
          number,
          data: res.data,
        },
        res.ok ? 200 : res.status
      );
    }

    // Enviar mídia
    if (rota === "/api/rpc/enviarMidia" || rota === "/api/evolution/send-media") {
      const number = limparTelefone(body.number || body.telefone || body.remoteJid);
      const mediatype = String(body.mediatype || body.tipo || "image").trim();
      const media = String(body.media || body.url || "").trim();
      if (!number) return json({ error: "Telefone/número inválido." }, 400);
      if (!media) return json({ error: "Informe a URL ou base64 da mídia." }, 400);

      const payload = { number, mediatype, media };
      if (body.caption || body.legenda) payload.caption = String(body.caption || body.legenda);
      if (body.fileName || body.nomeArquivo) payload.fileName = String(body.fileName || body.nomeArquivo);
      if (body.mimetype) payload.mimetype = String(body.mimetype);
      if (body.delay != null) payload.delay = Number(body.delay) || 0;

      const res = await evoRequest(env, "/message/sendMedia/{instance}", {
        method: "POST",
        body,
        payload,
      });

      return json(
        {
          ok: res.ok,
          status: res.status,
          instance: res.instance,
          number,
          data: res.data,
        },
        res.ok ? 200 : res.status
      );
    }

    if (rota === "/api/rpc/listarLeadsTenant") {
      const snap = await db.collection("leads").get();
      return json({ leads: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
    }

    if (rota === "/api/lead") {
      const ref = db.collection("leads").doc(body.id);
      const atual = await ref.get();
      if (!atual.exists) return json({ error: "Lead inexistente" }, 404);
      if (body.op === "get") return json({ data: atual.data(), rev: atual.rev });
      if (body.rev != null && atual.rev !== body.rev) {
        return json({ error: "A ficha foi alterada. Reabra e tente novamente." }, 409);
      }
      if (body.op === "update") await ref.update(body.data || {});
      else if (body.op === "delete") await ref.delete();
      else return json({ error: "Operação inválida" }, 400);
      return json(true);
    }

    return json({ error: "Rota inexistente" }, 404);
  },

  async scheduled(event, env, ctx) {
    const db = createDb(env.DB);
    ctx.waitUntil(
      db
        .collection("jobs")
        .doc(`followup-${new Date().toISOString().slice(0, 10)}`)
        .set({ executadoEm: Date.now(), cron: event.cron }, { merge: true })
    );
  },
};