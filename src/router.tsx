import { createRouter as createTanStackRouter } from "@tanstack/react-router";

import { PageLoader } from "@/components/loading";
import { ErrorPage } from "@/components/status-screens";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
	const router = createTanStackRouter({
		routeTree,
		scrollRestoration: true,
		defaultPreload: "intent",
		defaultPreloadStaleTime: 0,
		defaultPendingComponent: () => <PageLoader />,
		defaultPendingMs: 120,
		defaultPendingMinMs: 320,
		defaultErrorComponent: ErrorPage,
	});

	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
