// A small stand-in for a Supabase project, for tests that need the REAL database rules: every request runs in a local
// PostgreSQL database with the real migrations, as the role and player Supabase would use. It answers the few Auth,
// REST and Realtime calls the game makes. Realtime follows the documented protocol (version 2.0.0).
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import http from "node:http";

const ROOT = new URL("../../../", import.meta.url).pathname;
const SQL = `${ROOT}Backend/supabase`;
export const SERVICE_KEY = "local-service-key";

function psqlSync(db, sql) {
  const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db], { input: sql, encoding: "utf8", maxBuffer: 64e6 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

/** A fresh database with every migration. */
export function createDatabase(db) {
  psqlSync("postgres", `drop database if exists ${db};`);
  psqlSync("postgres", `create database ${db};`);
  psqlSync(db, readFileSync(`${SQL}/tests/mock_supabase.sql`, "utf8"));
  psqlSync(db, readFileSync(`${SQL}/tests/strict_privileges.sql`, "utf8"));
  for (const f of readdirSync(`${SQL}/migrations`).filter((x) => x.endsWith(".sql")).sort()) psqlSync(db, readFileSync(`${SQL}/migrations/${f}`, "utf8"));
}

const quote = (v) => `'${String(v).replace(/'/g, "''")}'`;
const literal = (k, v) => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (k === "p_answers") return quote(`{${v.join(",")}}`);              // integer[]
  return typeof v === "object" ? `${quote(JSON.stringify(v))}::jsonb` : quote(v);
};
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`bad name ${s}`); return s; };

export class LocalBackend {
  constructor(db) { this.db = db; this.users = new Map(); this.sockets = new Set(); this.lastMessage = 0; this.log = []; this.tutorUrl = ""; this.tutorDown = false; }

  sql(text) { return psqlSync(this.db, text); }

  run(role, user, query) {
    return new Promise((resolve) => {
      const p = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", this.db]);
      let out = "", err = "";
      p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
      p.on("close", (code) => {
        void this.deliver();
        if (code === 0) return resolve({ status: 200, body: JSON.parse(out.trim().split("\n").at(-1) || "null") });
        const m = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(err);
        resolve({ status: m?.[1] === "42883" ? 404 : m?.[1] === "42501" ? 403 : 400, body: { code: m?.[1] === "42883" ? "PGRST202" : m?.[1], message: m?.[2] ?? err } });
      });
      p.stdin.end(`begin;\n\\o /dev/null\nselect set_config('request.jwt.claim.sub', ${quote(user ?? "")}, true); set local role ${role};\n\\o\n${query};\ncommit;\n`);
    });
  }

  session(id) {
    const now = Math.floor(Date.now() / 1000), b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp: now + 86400, iat: now, role: "authenticated" })}.c2ln`;
    this.users.set(token, id);
    return { access_token: token, token_type: "bearer", expires_in: 86400, expires_at: now + 86400, refresh_token: `refresh-${id}`, user: this.user(id) };
  }
  user(id) { return { id, aud: "authenticated", role: "authenticated", is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }; }

  /** One HTTP request to the project. */
  async handle(method, url, headers, raw) {
    const u = new URL(url), path = u.pathname, body = raw ? JSON.parse(raw) : null;
    const bearer = (headers.authorization ?? "").replace(/^Bearer /, "");
    const service = bearer === SERVICE_KEY || (headers.apikey === SERVICE_KEY && !this.users.has(bearer));
    const uid = this.users.get(bearer) ?? null, role = service ? "service_role" : uid ? "authenticated" : "anon";
    this.log.push(`${method} ${path}`);
    if (path === "/auth/v1/signup") { const id = randomUUID(); this.sql(`insert into auth.users (id, is_anonymous) values ('${id}', true);`); return { status: 200, body: this.session(id) }; }
    if (path === "/auth/v1/token") return { status: 200, body: this.session(String(body.refresh_token).replace("refresh-", "")) };
    if (path === "/auth/v1/user") return uid ? { status: 200, body: this.user(uid) } : { status: 401, body: { message: "invalid token" } };
    if (path === "/auth/v1/logout") return { status: 204, body: null };
    let m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(path);
    if (m) {
      const args = Object.entries(body ?? {}).map(([k, v]) => `${ident(k)} => ${literal(k, v)}`).join(", ");
      const r = await this.run(role, uid, `select coalesce(to_jsonb(public.${ident(m[1])}(${args})), 'null'::jsonb)`);
      if (r.status !== 200) this.log.push(`  ${m[1]} -> ${r.body.message}`);
      return r;
    }
    m = /^\/rest\/v1\/(\w+)$/.exec(path);
    if (m) {
      const table = ident(m[1]), where = [];
      for (const [k, v] of u.searchParams) if (/^(eq|neq)\./.test(v)) where.push(`${ident(k)} ${v.startsWith("eq") ? "=" : "<>"} ${quote(v.replace(/^n?eq\./, ""))}`);
      const cond = where.length ? ` where ${where.join(" and ")}` : "";
      if (method === "PATCH") return { ...(await this.run(role, uid, `update public.${table} set ${Object.entries(body).map(([k, v]) => `${ident(k)} = ${literal(k, v)}`).join(", ")}${cond}; select 'null'::jsonb`)), empty: true };
      if (method === "DELETE") return { ...(await this.run(role, uid, `delete from public.${table}${cond}; select 'null'::jsonb`)), empty: true };
      const cols = (u.searchParams.get("select") ?? "*").split(",").map((c) => (c === "*" ? c : ident(c))).join(", ");
      const [ok, ov] = (u.searchParams.get("order") ?? "").split("."), order = ok ? ` order by ${ident(ok)} ${ov === "desc" ? "desc" : "asc"}` : "";
      return this.run(role, uid, `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (select ${cols} from public.${table}${cond}${order} limit ${Number(u.searchParams.get("limit")) || 100}) t`);
    }
    if (path === "/functions/v1/tutor" && this.tutorUrl && !this.tutorDown) {
      const r = await fetch(this.tutorUrl, { method, headers: { authorization: headers.authorization ?? "", "content-type": "application/json" }, body: raw });
      return { status: r.status, body: await r.json() };
    }
    return { status: 404, body: { message: `not implemented: ${path}` } };
  }

  /** For the tutor function, which runs in its own process. */
  listen(port) {
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => { raw += d; });
      req.on("end", async () => {
        const r = await this.handle(req.method, `http://127.0.0.1:${port}${req.url}`, req.headers, raw).catch((e) => ({ status: 500, body: { message: String(e) } }));
        res.writeHead(r.status, { "content-type": "application/json" });
        res.end(r.body === null && r.status === 204 ? undefined : JSON.stringify(r.body));
      });
    });
    return new Promise((ok) => { server.listen(port, "127.0.0.1", () => ok(server)); });
  }

  /** Connects one browser context (HTTP and WebSocket). `net.offline` cuts both. */
  async connect(context, origin, net = { offline: false }) {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    await context.route(`${origin}/**`, async (route) => {
      const q = route.request();
      if (net.offline) return route.abort("internetdisconnected");
      if (q.method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
      const r = await this.handle(q.method(), q.url(), q.headers(), q.postData());
      if (net.offline) return route.abort("internetdisconnected");
      return route.fulfill({ status: r.empty && r.status === 200 ? 204 : r.status, headers: { ...cors, "content-type": "application/json" }, body: r.empty || r.status === 204 ? "" : JSON.stringify(r.body) });
    });
    await context.routeWebSocket((u) => u.origin.replace("wss", "https") === origin, (ws) => this.accept(ws, net));
    return net;
  }

  accept(ws, net) {
    if (net.offline) { void ws.close({ code: 1011 }); return; }
    const socket = { ws, net, topics: new Map(), open: true };
    this.sockets.add(socket);
    net.drop = () => { for (const t of socket.topics.keys()) this.leave(socket, t); socket.open = false; this.sockets.delete(socket); void ws.close({ code: 1011 }); };
    ws.onClose(() => { for (const t of [...socket.topics.keys()]) this.leave(socket, t); this.sockets.delete(socket); });
    ws.onMessage((data) => void this.message(socket, data));
  }

  send(s, ...frame) { if (s.open && !s.net.offline) try { s.ws.send(JSON.stringify(frame)); } catch { /* closed */ } }

  async message(s, data) {
    if (typeof data !== "string") {
      const b = Buffer.from(data), [, jl, rl, tl, el, ml] = b;
      let o = 7 + jl + rl;
      const topic = b.subarray(o, (o += tl)).toString(), event = b.subarray(o, (o += el)).toString(), payload = JSON.parse(b.subarray(o + ml).toString());
      if (s.topics.has(topic)) this.broadcast(topic, event, payload, s);
      return;
    }
    const [joinRef, ref, topic, event, payload] = JSON.parse(data);
    const reply = (status, response = {}) => this.send(s, joinRef, ref, topic, "phx_reply", { status, response });
    if (event === "heartbeat") return reply("ok");
    if (event === "phx_leave") { this.leave(s, topic); return reply("ok"); }
    if (event === "phx_join") {
      const uid = this.users.get(payload.access_token) ?? null;
      const allowed = uid && payload.config?.private && (await this.run("authenticated", uid, `select to_jsonb(public.kv_can_access_topic(${quote(topic.replace(/^realtime:/, ""))}))`)).body === true;
      if (!allowed) return reply("error", { reason: "Unauthorized: You do not have permissions to read from this Channel topic" });
      s.topics.set(topic, { joinRef, key: payload.config.presence?.key || uid, meta: null });
      reply("ok", { postgres_changes: [] });
      this.send(s, joinRef, null, topic, "presence_state", this.presence(topic));
      return;
    }
    if (event === "presence" && payload.event === "track") {
      const t = s.topics.get(topic);
      if (!t) return;
      t.meta = { phx_ref: randomUUID().slice(0, 8), ...payload.payload };
      reply("ok");
      this.toTopic(topic, "presence_diff", { joins: { [t.key]: { metas: [t.meta] } }, leaves: {} });
    } else if (event === "broadcast" && s.topics.has(topic)) this.broadcast(topic, payload.event, payload.payload, s);
  }

  presence(topic) { const out = {}; for (const s of this.sockets) { const t = s.topics.get(topic); if (t?.meta) out[t.key] = { metas: [t.meta] }; } return out; }
  leave(s, topic) { const t = s.topics.get(topic); s.topics.delete(topic); if (t?.meta) this.toTopic(topic, "presence_diff", { joins: {}, leaves: { [t.key]: { metas: [t.meta] } } }); }
  toTopic(topic, event, payload, except = null) { for (const s of this.sockets) if (s !== except && s.topics.has(topic)) this.send(s, null, null, topic, event, payload); }
  broadcast(topic, event, payload, except = null) { this.toTopic(topic, "broadcast", { type: "broadcast", event, payload }, except); }

  /** Messages the database sent with realtime.send(). */
  async deliver() {
    if (this.delivering) { this.more = true; return; }
    this.delivering = true;
    try {
      do {
        this.more = false;
        const rows = await new Promise((ok) => { const p = spawn("psql", ["-X", "-q", "-At", "-d", this.db, "-c", `select coalesce(jsonb_agg(to_jsonb(m) order by id), '[]') from realtime.messages m where id > ${this.lastMessage}`]); let o = ""; p.stdout.on("data", (d) => { o += d; }); p.on("close", () => ok(JSON.parse(o || "[]"))); });
        for (const r of rows) { this.lastMessage = r.id; this.broadcast(`realtime:${r.topic}`, r.event, r.payload); }
      } while (this.more);
    } finally { this.delivering = false; }
  }
}
