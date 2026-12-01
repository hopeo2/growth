import {
	CssBaseline,
	createTheme,
	GlobalStyles,
	ThemeProvider,
} from "@mui/material";
import { type ReactNode, useMemo } from "react";

import { useI18n } from "@/lib/i18n-react";
import { useThemeMode } from "@/lib/theme-mode-react";

const PERSIAN_FONT = [
	"Vazirmatn",
	"Vazir",
	"IRANSans",
	"Sahel",
	"Segoe UI",
	"Tahoma",
	"system-ui",
	"sans-serif",
].join(", ");

const LATIN_FONT = [
	"Inter",
	"ui-sans-serif",
	"system-ui",
	"-apple-system",
	"Segoe UI",
	"Roboto",
	"Helvetica",
	"Arial",
	"sans-serif",
].join(", ");

/**
 * A single MUI theme for both languages and both colour schemes. `direction`
 * is driven by the active language so menus, drawers and logical spacing all
 * mirror correctly in Persian (RTL).
 */
export function AppThemeProvider({ children }: { children: ReactNode }) {
	const { lang, dir } = useI18n();
	const { mode } = useThemeMode();
	const dark = mode === "dark";
	const body = dark ? "#0b0b12" : "#f6f6fb";

	const theme = useMemo(() => {
		const divider = dark ? "#2a2a3a" : "#e4e4e7";
		const paper = dark ? "#15151f" : "#ffffff";

		return createTheme({
			direction: dir,
			palette: {
				mode,
				primary: dark
					? { main: "#818cf8", light: "#a5b4fc", dark: "#6366f1" }
					: { main: "#4f46e5", light: "#818cf8", dark: "#3730a3" },
				secondary: dark
					? { main: "#e4e4e7", light: "#f4f4f5", dark: "#a1a1aa" }
					: { main: "#18181b", light: "#3f3f46", dark: "#09090b" },
				success: { main: dark ? "#34d399" : "#059669" },
				warning: { main: dark ? "#fbbf24" : "#d97706" },
				error: { main: dark ? "#f87171" : "#dc2626" },
				info: { main: dark ? "#38bdf8" : "#0284c7" },
				background: { default: body, paper },
				text: dark
					? { primary: "#f4f4f5", secondary: "#a1a1aa" }
					: { primary: "#18181b", secondary: "#71717a" },
				divider,
			},
			shape: { borderRadius: 12 },
			typography: {
				fontFamily: lang === "fa" ? PERSIAN_FONT : LATIN_FONT,
				h1: { fontWeight: 800, letterSpacing: "-0.025em" },
				h2: { fontWeight: 800, letterSpacing: "-0.02em" },
				h3: { fontWeight: 750, letterSpacing: "-0.02em" },
				h4: { fontWeight: 750, letterSpacing: "-0.015em" },
				h5: { fontWeight: 700 },
				h6: { fontWeight: 700 },
				subtitle1: { fontWeight: 650 },
				subtitle2: { fontWeight: 650 },
				button: { textTransform: "none", fontWeight: 650 },
			},
			components: {
				MuiButton: {
					defaultProps: { disableElevation: true },
					styleOverrides: {
						root: {
							borderRadius: 10,
							minHeight: 38,
							paddingInline: 16,
						},
						sizeSmall: { minHeight: 32, paddingInline: 12 },
					},
				},
				MuiCard: {
					defaultProps: { variant: "outlined" },
					styleOverrides: {
						root: {
							borderColor: divider,
							boxShadow: dark
								? "0 1px 2px rgba(0, 0, 0, 0.4)"
								: "0 1px 2px rgba(24, 24, 27, 0.04)",
							backgroundImage: "none",
						},
					},
				},
				MuiPaper: {
					styleOverrides: {
						root: { backgroundImage: "none" },
					},
				},
				MuiChip: {
					styleOverrides: {
						root: { fontWeight: 600, borderRadius: 8 },
						sizeSmall: { height: 24, fontSize: 12 },
					},
				},
				MuiOutlinedInput: {
					styleOverrides: {
						root: {
							borderRadius: 10,
							backgroundColor: dark ? "#1c1c28" : "#ffffff",
						},
						input: { fontSize: 14 },
					},
				},
				MuiAlert: {
					styleOverrides: {
						root: { borderRadius: 10, alignItems: "center" },
					},
				},
				MuiTableCell: {
					styleOverrides: {
						head: {
							fontSize: 11,
							textTransform: "uppercase",
							letterSpacing: "0.06em",
							color: dark ? "#a1a1aa" : "#71717a",
							fontWeight: 700,
							backgroundColor: dark ? "#1b1b27" : "#fafafa",
						},
						root: { borderColor: dark ? "#262633" : "#f1f1f4" },
					},
				},
				MuiListItemButton: {
					styleOverrides: {
						root: { borderRadius: 10 },
					},
				},
				MuiLinearProgress: {
					styleOverrides: {
						root: { borderRadius: 999, height: 7 },
					},
				},
				MuiTooltip: {
					defaultProps: { arrow: true },
				},
			},
		});
	}, [lang, dir, mode, dark, body]);

	return (
		<ThemeProvider theme={theme}>
			<CssBaseline enableColorScheme={false} />
			<GlobalStyles
				styles={{
					html: { scrollBehavior: "smooth", colorScheme: mode },
					body: { minHeight: "100vh", backgroundColor: body },
					"::selection": {
						backgroundColor: dark
							? "rgba(129, 140, 248, 0.28)"
							: "rgba(79, 70, 229, 0.18)",
					},
					"*::-webkit-scrollbar": { width: 10, height: 10 },
					"*::-webkit-scrollbar-thumb": {
						backgroundColor: dark ? "#3f3f52" : "#d4d4d8",
						borderRadius: 999,
						border: "2px solid transparent",
						backgroundClip: "content-box",
					},
					"*::-webkit-scrollbar-thumb:hover": {
						backgroundColor: dark ? "#52525b" : "#a1a1aa",
					},
					code: {
						fontFamily:
							"ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
					},
				}}
			/>
			{children}
		</ThemeProvider>
	);
}
