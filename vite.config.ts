import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

const config = defineConfig({
	resolve: { tsconfigPaths: true },
	server: {
		watch: {
			// Vite watches the project root. Python virtualenvs, the local
			// Postgres cluster and InstaPy runtime state contain tens of
			// thousands of files that the web app never imports; watching them
			// exhausts the OS inotify limit (`ENOSPC: file watchers reached`).
			ignored: [
				"**/.venv/**",
				"**/venv/**",
				"**/.pgdata/**",
				"**/__pycache__/**",
				"**/instapy-00/logs/**",
				"**/instapy-00/db/**",
				"**/instapy-00/workspace/**",
			],
		},
	},
	plugins: [
		// Console piping injects an endless EventSource into every page so
		// browser logs show up in the terminal. Browsers only allow ~6
		// connections per origin, so with 6+ tabs open all slots stay busy and
		// new tabs hang forever. Keep the other devtools helpers, drop the pipe.
		devtools({ consolePiping: { enabled: false } }),
		tanstackStart(),
		nitro(),
		viteReact(),
	],
});

export default config;
