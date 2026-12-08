import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";

import { NotFoundPage } from "@/components/status-screens";
import { getCurrentUser } from "@/lib/auth.functions";
import { dirFor } from "@/lib/i18n";
import { getLanguageFn } from "@/lib/i18n.functions";
import { LanguageProvider } from "@/lib/i18n-react";
import { NowProvider } from "@/lib/now-react";
import { getThemeModeFn } from "@/lib/theme-mode.functions";
import { ThemeModeProvider } from "@/lib/theme-mode-react";
import { getTimeZoneFn } from "@/lib/timezone.functions";
import { TimeZoneProvider } from "@/lib/timezone-react";
import { AppThemeProvider } from "@/theme";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ title: "Growly — Instagram growth automation" },
			{
				name: "description",
				content:
					"Manage Instagram accounts, automate growth tasks with InstaPy, and track the results.",
			},
		],
		links: [
			{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
			{ rel: "stylesheet", href: appCss },
		],
	}),
	beforeLoad: async () => {
		const [session, lang, themeMode, timeZone] = await Promise.all([
			getCurrentUser(),
			getLanguageFn(),
			getThemeModeFn(),
			getTimeZoneFn(),
		]);
		return { session, lang, themeMode, timeZone, now: Date.now() };
	},
	shellComponent: RootDocument,
	notFoundComponent: NotFoundPage,
});

function RootDocument({ children }: { children: React.ReactNode }) {
	const { lang, themeMode, timeZone, now } = Route.useRouteContext();

	return (
		<html lang={lang} dir={dirFor(lang)}>
			<head>
				<HeadContent />
			</head>
			<body>
				<LanguageProvider initialLang={lang}>
					<TimeZoneProvider initialTimeZone={timeZone}>
						<NowProvider initialNow={now}>
							<ThemeModeProvider initialMode={themeMode}>
								<AppThemeProvider>{children}</AppThemeProvider>
							</ThemeModeProvider>
						</NowProvider>
					</TimeZoneProvider>
				</LanguageProvider>
				<Scripts />
			</body>
		</html>
	);
}
