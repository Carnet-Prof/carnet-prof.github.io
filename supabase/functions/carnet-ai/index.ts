// Carnet prof : relais entre l'application et l'API Claude (fonction Edge Supabase, projet propre à Carnet prof).
// - La clé ANTHROPIC_API_KEY est un secret du projet Supabase : elle n'est jamais dans l'application.
// - Seuls les comptes connectés ET membres de Carnet prof (carnet_members, docs/supabase-comptes.sql) peuvent appeler.
// - L'application garde le SDK Anthropic : elle le pointe sur cette fonction (baseURL …/functions/v1/carnet-ai), qui reçoit
//   donc POST …/carnet-ai/v1/messages. La demande est revérifiée (modèles, taille, outils permis) puis transmise telle quelle ;
//   la réponse (y compris en flux, « stream ») est renvoyée sans être lue.
// - Pas de limite d'appels (choix de Gabin) : chaque appel est seulement compté (carnet_ai_usage).
// Déploiement : supabase functions deploy carnet-ai --no-verify-jwt (la session est vérifiée ici même).

const ORIGINS = ["https://gab1point0.github.io", "https://carnet-prof.github.io", "http://localhost:5173", "http://localhost:4173"];
const MODELS = new Set(["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]);
const BETAS = new Set(["server-side-fallback-2026-07-01"]);
const KEYS = new Set(["model", "max_tokens", "system", "messages", "output_config", "tools", "tool_choice", "stream", "fallbacks", "temperature", "thinking", "stop_sequences"]);
const MAX_BODY = 30_000_000; // photos et PDF de référentiels
const MAX_TOKENS = 32_000;

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") || "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Expose-Headers": "request-id",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

Deno.serve(async (req) => {
  const base = cors(req);
  // Erreurs au format de l'API Claude : le SDK de l'application les comprend.
  const fail = (status: number, type: string, message: string) =>
    new Response(JSON.stringify({ type: "error", error: { type, message } }), { status, headers: { ...base, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: base });
  if (req.method !== "POST" || !new URL(req.url).pathname.endsWith("/v1/messages")) return fail(404, "not_found_error", "introuvable");

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return fail(503, "api_error", "not_configured");

  // 1. Compte connecté et membre de Carnet EPS ?
  const supaUrl = Deno.env.get("SUPABASE_URL") || "";
  const auth = req.headers.get("Authorization") || "";
  const anon = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!/^Bearer .+/.test(auth)) return fail(401, "authentication_error", "session");
  const asUser = (fn: string) =>
    fetch(`${supaUrl}/rest/v1/rpc/${fn}`, { method: "POST", headers: { Authorization: auth, apikey: anon, "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
  const who = await fetch(`${supaUrl}/auth/v1/user`, { headers: { Authorization: auth, apikey: anon } }).catch(() => null);
  if (!who || !who.ok) return fail(401, "authentication_error", "session");
  await who.body?.cancel();
  const member = await asUser("carnet_is_member");
  if (!member || !member.ok || (await member.json()) !== true) return fail(403, "permission_error", "not_member");

  // 2. Demande permise ?
  const raw = await req.text();
  if (raw.length > MAX_BODY) return fail(413, "request_too_large", "too_big");
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "invalid_request_error", "bad_json");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "invalid_request_error", "bad_json");
  if (!MODELS.has(String(body.model))) return fail(400, "invalid_request_error", "Modèle non permis.");
  const max = Number(body.max_tokens);
  if (!Number.isInteger(max) || max < 1 || max > MAX_TOKENS) return fail(400, "invalid_request_error", "max_tokens non permis.");
  for (const k of Object.keys(body)) if (!KEYS.has(k)) return fail(400, "invalid_request_error", `Paramètre non permis : ${k}`);
  const tools = body.tools;
  if (tools !== undefined) {
    const ok = (t: unknown) => {
      const x = t as { type?: unknown; max_uses?: unknown } | null;
      return !!x && typeof x === "object" && /^web_search_\d{8}$/.test(String(x.type)) && Number.isInteger(x.max_uses) && Number(x.max_uses) >= 1 && Number(x.max_uses) <= 6;
    };
    if (!Array.isArray(tools) || tools.length > 1 || !tools.every(ok)) return fail(400, "invalid_request_error", "Seule la recherche web (6 recherches au plus) est permise.");
  }
  if (body.fallbacks !== undefined && body.fallbacks !== "default") return fail(400, "invalid_request_error", "fallbacks non permis.");
  const betas = (req.headers.get("anthropic-beta") || "").split(",").map((s) => s.trim()).filter((b) => BETAS.has(b));

  // 3. Compté (sans attendre), puis transmis à Claude avec la clé du projet.
  asUser("carnet_ai_log").then((r) => r?.body?.cancel()).catch(() => {});
  const up = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": req.headers.get("anthropic-version") || "2023-06-01",
      "content-type": "application/json",
      ...(betas.length ? { "anthropic-beta": betas.join(",") } : {}),
    },
    body: raw,
  }).catch(() => null);
  if (!up) return fail(502, "api_error", "Claude injoignable.");
  const headers: Record<string, string> = { ...base, "Content-Type": up.headers.get("content-type") || "application/json" };
  const rid = up.headers.get("request-id");
  if (rid) headers["request-id"] = rid;
  return new Response(up.body, { status: up.status, headers });
});
