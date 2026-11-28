#!/usr/bin/env node
/**
 * A local browser UI for the Growly database.
 *
 *   npm run db:ui      # then open http://localhost:4984
 *
 * Unlike Drizzle Studio, the page itself is served from this machine and
 * talks to Postgres directly over DATABASE_URL, so it needs no external
 * website, no browser "local network" permission, and no internet access.
 * It binds to 127.0.0.1 only, so nothing outside your machine can reach it.
 */
import { createServer } from "node:http";
import process from "node:process";
import { config } from "dotenv";
import postgres from "postgres";

config({ quiet: true });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
	console.error("DATABASE_URL is not set. Copy .env.example to .env first.");
	process.exit(1);
}

const PORT = Number(process.env.DB_UI_PORT ?? 4984);
const HOST = "127.0.0.1";
const PAGE_SIZE = 100;

const sql = postgres(connectionString, { max: 4 });

const connectionLabel = (() => {
	const parsed = new URL(connectionString);
	return `${parsed.username}@${parsed.hostname}:${parsed.port}/${parsed.pathname.replace(/^\//, "")}`;
})();

function quoteIdent(name) {
	return `"${String(name).replace(/"/g, '""')}"`;
}

function sanitize(value) {
	if (value === null || value === undefined) return null;
	if (value instanceof Date) return value.toISOString();
	if (typeof value === "bigint") return value.toString();
	if (Buffer.isBuffer(value)) return `\\x${value.toString("hex")}`;
	if (typeof value === "object") return JSON.stringify(value);
	return value;
}

function sanitizeRows(rows) {
	return rows.map((row) => {
		const out = {};
		for (const [key, value] of Object.entries(row)) out[key] = sanitize(value);
		return out;
	});
}

async function tableNames() {
	const rows = await sql`
		select tablename from pg_tables
		where schemaname = 'public' order by tablename`;
	return rows.map((row) => row.tablename);
}

async function listTables() {
	const names = await tableNames();
	const tables = [];
	for (const name of names) {
		const [row] = await sql.unsafe(
			`select count(*)::int as n from ${quoteIdent(name)}`,
		);
		tables.push({ name, rows: row.n });
	}
	return tables;
}

async function readTable(name, limit, offset) {
	if (!(await tableNames()).includes(name)) {
		throw new Error(`Unknown table: ${name}`);
	}
	const columns = await sql`
		select column_name as name, data_type as type, is_nullable as nullable
		from information_schema.columns
		where table_schema = 'public' and table_name = ${name}
		order by ordinal_position`;
	const [count] = await sql.unsafe(
		`select count(*)::int as n from ${quoteIdent(name)}`,
	);
	const rows = await sql.unsafe(
		`select * from ${quoteIdent(name)} limit ${Number(limit)} offset ${Number(offset)}`,
	);
	return { columns, rows: sanitizeRows(rows), total: count.n };
}

async function runQuery(text) {
	const result = await sql.unsafe(text);
	return { rows: Array.isArray(result) ? sanitizeRows(result) : [] };
}

function readBody(req) {
	return new Promise((resolve, reject) => {
		let raw = "";
		req.on("data", (chunk) => {
			raw += chunk;
			if (raw.length > 1_000_000) reject(new Error("Request too large"));
		});
		req.on("end", () => {
			try {
				resolve(raw ? JSON.parse(raw) : {});
			} catch (error) {
				reject(error);
			}
		});
		req.on("error", reject);
	});
}

function sendJson(res, status, body) {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"content-length": Buffer.byteLength(payload),
	});
	res.end(payload);
}

const server = createServer(async (req, res) => {
	try {
		const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);

		if (url.pathname === "/") {
			res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
			res.end(PAGE.replace("__CONNECTION__", connectionLabel));
			return;
		}
		if (url.pathname === "/api/tables") {
			sendJson(res, 200, { tables: await listTables() });
			return;
		}
		if (url.pathname === "/api/table") {
			const name = url.searchParams.get("name") ?? "";
			const limit = Math.min(
				Number(url.searchParams.get("limit") ?? PAGE_SIZE) || PAGE_SIZE,
				500,
			);
			const offset = Math.max(
				Number(url.searchParams.get("offset") ?? 0) || 0,
				0,
			);
			sendJson(res, 200, await readTable(name, limit, offset));
			return;
		}
		if (url.pathname === "/api/query" && req.method === "POST") {
			const body = await readBody(req);
			const text = String(body.sql ?? "").trim();
			if (!text) {
				sendJson(res, 400, { error: "Empty query" });
				return;
			}
			sendJson(res, 200, await runQuery(text));
			return;
		}
		sendJson(res, 404, { error: "Not found" });
	} catch (error) {
		sendJson(res, 500, {
			error: error instanceof Error ? error.message : String(error),
		});
	}
});

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Growly database</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.45 system-ui, -apple-system, Segoe UI, sans-serif;
         color: #18181b; background: #fafafa; display: flex; min-height: 100vh; }
  aside { width: 260px; flex: 0 0 260px; border-right: 1px solid #e4e4e7;
          background: #fff; padding: 16px; overflow-y: auto; }
  h1 { font-size: 15px; margin: 0 0 2px; }
  .muted { color: #71717a; font-size: 12px; margin: 0 0 14px; word-break: break-all; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .5px;
       color: #71717a; margin: 0 0 8px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li button { width: 100%; text-align: left; border: 0; background: none;
              padding: 7px 9px; border-radius: 7px; cursor: pointer; font: inherit;
              display: flex; justify-content: space-between; gap: 8px; }
  li button:hover { background: #f4f4f5; }
  li button.active { background: #eef2ff; color: #4338ca; font-weight: 600; }
  li .n { color: #a1a1aa; font-size: 12px; }
  main { flex: 1; padding: 20px 24px; min-width: 0; }
  .card { background: #fff; border: 1px solid #e4e4e7; border-radius: 10px; overflow: auto; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #f0f0f1;
           vertical-align: top; max-width: 420px; overflow-wrap: anywhere; }
  th { position: sticky; top: 0; background: #fafafa; font-weight: 600;
       white-space: nowrap; }
  th small { font-weight: 400; color: #a1a1aa; }
  td.null { color: #a1a1aa; font-style: italic; }
  .bar { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
  button.act { border: 1px solid #d4d4d8; background: #fff; border-radius: 7px;
               padding: 5px 11px; cursor: pointer; font: inherit; }
  button.act:hover:not(:disabled) { background: #f4f4f5; }
  button.act:disabled { opacity: .45; cursor: default; }
  .grow { flex: 1; }
  .err { color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca;
         padding: 10px 12px; border-radius: 8px; margin-bottom: 12px;
         white-space: pre-wrap; }
  .query { margin-top: 22px; }
  textarea { width: 100%; min-height: 84px; font: 13px ui-monospace, Menlo, monospace;
             padding: 10px; border: 1px solid #d4d4d8; border-radius: 8px; resize: vertical; }
  .hint { color: #a1a1aa; font-size: 12px; margin-top: 6px; }
</style>
</head>
<body>
<aside>
  <h1>Growly database</h1>
  <p class="muted">__CONNECTION__</p>
  <h2>Tables</h2>
  <ul id="tables"></ul>
  <p class="hint">Read-only browsing is safest; the SQL box can write.</p>
</aside>
<main>
  <div id="notice"></div>
  <div id="view"><p class="hint">Pick a table on the left, or run a query below.</p></div>

  <section class="query">
    <h2>SQL</h2>
    <textarea id="sql" spellcheck="false">select * from profiles limit 20;</textarea>
    <div class="bar" style="margin-top:8px">
      <button class="act" id="run">Run query</button>
      <span class="hint">One statement at a time. Ctrl/Cmd+Enter also runs.</span>
    </div>
  </section>
</main>
<script>
var state = { table: null, offset: 0, limit: 100 };

function esc(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
  });
}

function cell(v) {
  if (v === null || v === undefined) return '<td class="null">null</td>';
  return "<td>" + esc(v) + "</td>";
}

function renderRows(columns, rows) {
  if (!rows.length) return '<p class="hint">(0 rows)</p>';
  var head = rows[0];
  var keys = columns && columns.length
    ? columns.map(function (c) { return c.name; })
    : Object.keys(head);
  var html = '<div class="card"><table><thead><tr>';
  var i;
  for (i = 0; i < keys.length; i++) {
    var col = (columns || []).filter(function (c) { return c.name === keys[i]; })[0];
    html += "<th>" + esc(keys[i]) + (col ? " <small>" + esc(col.type) + "</small>" : "") + "</th>";
  }
  html += "</tr></thead><tbody>";
  for (var r = 0; r < rows.length; r++) {
    html += "<tr>";
    for (i = 0; i < keys.length; i++) html += cell(rows[r][keys[i]]);
    html += "</tr>";
  }
  return html + "</tbody></table></div>";
}

function showError(message) {
  document.getElementById("notice").innerHTML = '<div class="err">' + esc(message) + "</div>";
}

function clearError() { document.getElementById("notice").innerHTML = ""; }

function loadTables() {
  fetch("/api/tables").then(function (r) { return r.json(); }).then(function (d) {
    var ul = document.getElementById("tables");
    ul.innerHTML = "";
    d.tables.forEach(function (t) {
      var li = document.createElement("li");
      var b = document.createElement("button");
      b.innerHTML = "<span>" + esc(t.name) + '</span><span class="n">' + t.rows + "</span>";
      b.className = state.table === t.name ? "active" : "";
      b.onclick = function () { openTable(t.name, 0); };
      li.appendChild(b);
      ul.appendChild(li);
    });
  }).catch(function (e) { showError(e.message); });
}

function openTable(name, offset) {
  state.table = name;
  state.offset = offset;
  clearError();
  fetch("/api/table?name=" + encodeURIComponent(name) + "&offset=" + offset + "&limit=" + state.limit)
    .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
    .then(function (res) {
      if (!res.ok) { showError(res.body.error); return; }
      var from = res.body.total === 0 ? 0 : res.body.rows.length ? offset + 1 : 0;
      var to = offset + res.body.rows.length;
      document.getElementById("view").innerHTML =
        '<div class="bar"><strong>' + esc(name) + "</strong>" +
        '<span class="hint">' + from + "-" + to + " of " + res.body.total + "</span>" +
        '<span class="grow"></span>' +
        '<button class="act" id="prev"' + (offset <= 0 ? " disabled" : "") + ">Prev</button>" +
        '<button class="act" id="next"' + (to >= res.body.total ? " disabled" : "") + ">Next</button></div>" +
        renderRows(res.body.columns, res.body.rows);
      var prev = document.getElementById("prev");
      var next = document.getElementById("next");
      if (prev) prev.onclick = function () { openTable(name, Math.max(0, offset - state.limit)); };
      if (next) next.onclick = function () { openTable(name, offset + state.limit); };
    })
    .catch(function (e) { showError(e.message); });
  loadTables();
}

function runQuery() {
  var text = document.getElementById("sql").value;
  clearError();
  fetch("/api/query", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql: text })
  }).then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
    .then(function (res) {
      if (!res.ok) { showError(res.body.error); return; }
      state.table = null;
      document.getElementById("view").innerHTML = renderRows(null, res.body.rows);
      loadTables();
    })
    .catch(function (e) { showError(e.message); });
}

document.getElementById("run").onclick = runQuery;
document.getElementById("sql").addEventListener("keydown", function (e) {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); runQuery(); }
});
loadTables();
</script>
</body>
</html>`;

server.listen(PORT, HOST, () => {
	console.log(`Growly database UI: http://localhost:${PORT}`);
	console.log(`Database: ${connectionLabel}`);
	console.log("Press Ctrl-C to stop.");
});
