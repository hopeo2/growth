#!/usr/bin/env node
import process from "node:process";
/**
 * A tiny SQL console for the local database.
 *
 *   npm run db:sql                       # interactive prompt
 *   npm run db:sql -- "select 1"         # run one statement and exit
 *
 * It connects with DATABASE_URL from `.env` (the same connection the app
 * uses) so you don't need `psql` installed. Type `.help` at the prompt.
 */
import { createInterface } from "node:readline/promises";
import { config } from "dotenv";
import postgres from "postgres";

config({ quiet: true });

const url = process.env.DATABASE_URL;
if (!url) {
	console.error("DATABASE_URL is not set. Copy .env.example to .env first.");
	process.exit(1);
}

const sql = postgres(url, { max: 1, onnotice: () => {} });

function show(rows) {
	if (!Array.isArray(rows)) {
		console.log(rows);
		return;
	}
	if (rows.length === 0) {
		console.log("(0 rows)");
		return;
	}
	const printable = rows.map((row) => {
		const out = {};
		for (const [key, value] of Object.entries(row)) {
			out[key] = value instanceof Date ? value.toISOString() : value;
		}
		return out;
	});
	console.table(printable);
	console.log(`(${rows.length} row${rows.length === 1 ? "" : "s"})`);
}

async function meta(command) {
	if (command === ".help") {
		console.log(`Available commands:
  .tables             list tables in the public schema
  .columns <table>    show a table's columns
  .counts             row count for every table
  .quit               leave the console`);
		return true;
	}
	if (command === ".tables") {
		show(
			await sql`select tablename as table from pg_tables
				where schemaname = 'public' order by tablename`,
		);
		return true;
	}
	if (command.startsWith(".columns")) {
		const table = command.split(/\s+/)[1];
		if (!table) {
			console.log("usage: .columns <table>");
			return true;
		}
		show(
			await sql`select column_name as column, data_type as type, is_nullable as nullable
				from information_schema.columns
				where table_schema = 'public' and table_name = ${table}
				order by ordinal_position`,
		);
		return true;
	}
	if (command === ".counts") {
		const tables =
			await sql`select tablename from pg_tables where schemaname = 'public' order by tablename`;
		const rows = [];
		for (const { tablename } of tables) {
			const [row] = await sql.unsafe(
				`select count(*)::int as n from ${quote(tablename)}`,
			);
			rows.push({ table: tablename, rows: row.n });
		}
		show(rows);
		return true;
	}
	return false;
}

function quote(name) {
	return `"${name.replace(/"/g, '""')}"`;
}

async function run(statement) {
	try {
		show(await sql.unsafe(statement));
	} catch (error) {
		console.error(`! ${error.message}`);
	}
}

const oneShot = process.argv.slice(2).join(" ").trim();
if (oneShot) {
	await run(oneShot);
	await sql.end({ timeout: 5 });
	process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
console.log("Growly SQL console — type .help for commands, .quit to exit.");
for (;;) {
	let line;
	try {
		line = (await rl.question("growly=> ")).trim();
	} catch {
		break; // Ctrl-D
	}
	if (!line) continue;
	if (line === ".quit" || line === "\\q") break;
	if (line.startsWith(".")) {
		if (!(await meta(line))) console.log(`! unknown command: ${line}`);
		continue;
	}
	await run(line);
}
rl.close();
await sql.end({ timeout: 5 });
