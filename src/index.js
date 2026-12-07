import { createDb } from "./d1-store.js";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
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
      if (sid) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(await sha256Hex(sid)).run();
      return json(true, 200, {
        "Set-Cookie": "drsid=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0",
      });
    }

    if (rota === "/api/login") {
      const email = String(body.email || "").trim().toLowerCase();
      const senha = String(body.senha || "");
      if (!email || !senha) return json({ error: "Informe e-mail e senha." }, 400);
      const contaDb = await env.DB.prepare("SELECT email, uid FROM accounts WHERE email = ?").bind(email).first();
      if (!contaDb) return json({ error: "E-mail ou senha incorretos." }, 401);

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

    if (rota === "/api/rpc/statusEvolution") {
      const baseUrl = String(env.EVOLUTION_URL || "https://evo.drsistemas.net.br").replace(/\/+$/, "");
      const instance = encodeURIComponent(env.EVOLUTION_INSTANCE || "dr_sistemas_local");
      const apiKey = env.EVOLUTION_API_KEY || "DR_SISTEMAS_SECRET_2026";
      const resp = await fetch(`${baseUrl}/instance/connectionState/${instance}`, {
        headers: { apikey: apiKey },
      });
      const data = await resp.json().catch(() => ({}));
      return json(
        { status: resp.status, instance: env.EVOLUTION_INSTANCE || "dr_sistemas_local", data },
        resp.ok ? 200 : resp.status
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