import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";
import { MaintenancePage } from "@/components/status-screens";
import { getPublicConfig } from "@/lib/auth.functions";

export const Route = createFileRoute("/_authenticated")({
	loader: () => getPublicConfig(),
	beforeLoad: ({ context, location }) => {
		if (!context.session) {
			throw redirect({
				to: "/login",
				search: { redirect: location.href },
			});
		}
	},
	component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
	const { session } = Route.useRouteContext();
	const config = Route.useLoaderData();

	if (!session) {
		return null;
	}

	// Maintenance mode blocks the product for regular users. Admins keep
	// access so they can turn the switch off again; the worker API and the
	// scheduler do not go through this layout.
	if (config.maintenanceMode && session.role !== "admin") {
		return <MaintenancePage />;
	}

	return (
		<AppShell session={session}>
			<Outlet />
		</AppShell>
	);
}
