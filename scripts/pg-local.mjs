#!/usr/bin/env node
/**
 * Manage a local, self-contained Postgres cluster for Growly.
 *
 *   node scripts/pg-local.mjs start    # initdb on first run, then start
 *   node scripts/pg-local.mjs stop
 *   node scripts/pg-local.mjs status
 *   node scripts/pg-local.mjs reset    # stop and delete the data directory
 *
 * The Postgres binaries ship with the `embedded-postgres` package, so no
 * system Postgres and no root access are required. The server is launched
 * through `pg_ctl`, which detaches it from this script — unlike the
 * `EmbeddedPostgres` class, whose server is killed when the spawning Node
 * process exits.
 *
 * Data lives in `.pgdata/` (git-ignored). Override with:
 *   PG_LOCAL_DATA, PG_LOCAL_PORT, PG_LOCAL_USER, PG_LOCAL_PASSWORD, PG_LOCAL_DB
 */
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import postgres from "postgres";

const ROOT = path.resolve(import.meta.dirname, "..");

const DATA_DIR = path.resolve(
	process.env.PG_LOCAL_DATA ?? path.join(ROOT, ".pgdata"),
);
const PORT = Number(process.env.PG_LOCAL_PORT ?? process.env.PGPORT ?? 5433);
const USER = process.env.PG_LOCAL_USER ?? "postgres";
const PASSWORD = process.env.PG_LOCAL_PASSWORD ?? "postgres";
const DATABASE = process.env.PG_LOCAL_DB ?? "growly";

const LOG_FILE = path.join(DATA_DIR, "postgres.log");
const VERSION_FILE = path.join(DATA_DIR, "PG_VERSION");

const PLATFORM = { linux: "linux", darwin: "darwin", win32: "windows" }[
	process.platform
];

function fail(message) {
	console.error(`\n✖ ${message}\n`);
	process.exit(1);
}

function indent(text) {
	return text
		.split("\n")
		.filter((line) => line.trim() !== "")
		.map((line) => `  │ ${line}`)
		.join("\n");
}

async function loadBinaries() {
	if (!PLATFORM) {
		fail(`Unsupported platform "${process.platform}".`);
	}
	const packageName = `@embedded-postgres/${PLATFORM}-${process.arch}`;
	try {
		return await import(packageName);
	} catch (error) {
		fail(`Could not load ${packageName}. Run \`npm install\` first.\n${error}`);
	}
}

const bins = await loadBinaries();

const isInitialised = () => existsSync(VERSION_FILE);

function isRunning() {
	if (!isInitialised()) return false;
	const result = spawnSync(bins.pg_ctl, ["-D", DATA_DIR, "status"], {
		stdio: "ignore",
	});
	return result.status === 0;
}

function initialise() {
	console.log(`Initialising a Postgres cluster in ${DATA_DIR} …`);
	mkdirSync(DATA_DIR, { recursive: true });

	const passwordFile = path.join(tmpdir(), `growly-pg-${process.pid}.pw`);
	writeFileSync(passwordFile, `${PASSWORD}\n`, { mode: 0o600 });
	try {
		const result = spawnSync(
			bins.initdb,
			[
				`--pgdata=${DATA_DIR}`,
				"--auth=scram-sha-256",
				`--username=${USER}`,
				`--pwfile=${passwordFile}`,
				"--encoding=UTF8",
			],
			{ stdio: "inherit" },
		);
		if (result.status !== 0) fail("initdb failed.");
	} finally {
		rmSync(passwordFile, { force: true });
	}
}

function quoteIdentifier(name) {
	return `"${name.replace(/"/g, '""')}"`;
}

async function ensureDatabase() {
	const sql = postgres({
		host: "localhost",
		port: PORT,
		username: USER,
		password: PASSWORD,
		database: "postgres",
		max: 1,
	});
	try {
		const existing = await sql`
			select 1 from pg_database where datname = ${DATABASE}
		`;
		if (existing.length === 0) {
			await sql.unsafe(`CREATE DATABASE ${quoteIdentifier(DATABASE)}`);
			console.log(`Created database "${DATABASE}".`);
		}
	} finally {
		await sql.end({ timeout: 5 });
	}
}

async function start() {
	if (!isInitialised()) initialise();

	if (isRunning()) {
		console.log(`Postgres is already running on port ${PORT}.`);
	} else {
		const result = spawnSync(
			bins.pg_ctl,
			[
				"-D",
				DATA_DIR,
				"-l",
				LOG_FILE,
				"-o",
				`-p ${PORT} -c listen_addresses=localhost`,
				"-w",
				"-t",
				"60",
				"start",
			],
			{ stdio: "inherit" },
		);
		if (result.status !== 0) {
			fail(`pg_ctl could not start Postgres. Recent log:\n${tailLog()}`);
		}
	}

	await ensureDatabase();

	console.log(
		[
			"",
			`✔ Local Postgres is ready on port ${PORT}.`,
			`  DATABASE_URL="postgresql://${USER}:${PASSWORD}@localhost:${PORT}/${DATABASE}"`,
			"",
		].join("\n"),
	);
}

function stop() {
	if (!isInitialised()) {
		console.log("No local cluster has been initialised yet.");
		return;
	}
	if (!isRunning()) {
		console.log("Postgres is not running.");
		return;
	}
	const result = spawnSync(
		bins.pg_ctl,
		["-D", DATA_DIR, "-m", "fast", "-w", "-t", "60", "stop"],
		{ stdio: "inherit" },
	);
	if (result.status !== 0) fail("pg_ctl could not stop Postgres.");
	console.log("✔ Local Postgres stopped.");
}

function status() {
	if (!isInitialised()) {
		console.log("Local Postgres: not initialised.");
		return;
	}
	const running = isRunning();
	console.log(
		`Local Postgres: ${running ? `running on port ${PORT}` : "stopped"}.`,
	);
	console.log(`Data directory: ${DATA_DIR}`);
}

function reset() {
	if (isRunning()) stop();
	rmSync(DATA_DIR, { recursive: true, force: true });
	console.log(`✔ Removed ${DATA_DIR}.`);
}

function tailLog() {
	try {
		const lines = readFileSync(LOG_FILE, "utf8").trim().split("\n");
		return indent(lines.slice(-15).join("\n"));
	} catch {
		return "  │ (no log available)";
	}
}

const COMMANDS = { start, stop, status, reset };
const command = process.argv[2] ?? "start";

if (!(command in COMMANDS)) {
	console.error(
		`Unknown command "${command}". Use one of: ${Object.keys(COMMANDS).join(", ")}.`,
	);
	process.exit(1);
}

await COMMANDS[command]();
