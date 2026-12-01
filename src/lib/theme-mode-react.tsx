import DarkModeRoundedIcon from "@mui/icons-material/DarkModeRounded";
import LightModeRoundedIcon from "@mui/icons-material/LightModeRounded";
import IconButton from "@mui/material/IconButton";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";

import { useI18n } from "@/lib/i18n-react";
import {
	DEFAULT_THEME_MODE,
	THEME_COOKIE,
	type ThemeMode,
} from "@/lib/theme-mode";

interface ThemeModeValue {
	mode: ThemeMode;
	setMode: (mode: ThemeMode) => void;
	toggleMode: () => void;
}

const ThemeModeContext = createContext<ThemeModeValue | null>(null);

function applyThemeMode(mode: ThemeMode) {
	if (typeof document === "undefined") return;
	document.documentElement.dataset.theme = mode;
	document.documentElement.style.colorScheme = mode;
}

export function ThemeModeProvider({
	initialMode = DEFAULT_THEME_MODE,
	children,
}: {
	initialMode?: ThemeMode;
	children: ReactNode;
}) {
	const [mode, setModeState] = useState<ThemeMode>(initialMode);

	useEffect(() => {
		applyThemeMode(mode);
	}, [mode]);

	const setMode = useCallback((next: ThemeMode) => {
		setModeState(next);
		applyThemeMode(next);
		if (typeof document !== "undefined") {
			// A plain (non-httpOnly) cookie so the server renders the same
			// theme on the next full page load.
			document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
		}
	}, []);

	const value = useMemo<ThemeModeValue>(
		() => ({
			mode,
			setMode,
			toggleMode: () => setMode(mode === "dark" ? "light" : "dark"),
		}),
		[mode, setMode],
	);

	return (
		<ThemeModeContext.Provider value={value}>
			{children}
		</ThemeModeContext.Provider>
	);
}

export function useThemeMode(): ThemeModeValue {
	const value = useContext(ThemeModeContext);
	if (!value) {
		throw new Error("useThemeMode must be used inside <ThemeModeProvider>");
	}
	return value;
}

/** Small navbar button that flips between the light and dark themes. */
export function ThemeModeToggle() {
	const { mode, toggleMode } = useThemeMode();
	const { t } = useI18n();
	const dark = mode === "dark";

	return (
		<IconButton
			type="button"
			onClick={toggleMode}
			size="small"
			color="secondary"
			aria-label={t({
				fa: dark ? "تغییر به حالت روشن" : "تغییر به حالت تاریک",
				en: dark ? "Switch to light mode" : "Switch to dark mode",
			})}
			title={t({
				fa: dark ? "حالت روشن" : "حالت تاریک",
				en: dark ? "Light mode" : "Dark mode",
			})}
			sx={{
				border: 1,
				borderColor: "divider",
				borderRadius: 2,
				width: 34,
				height: 34,
			}}
		>
			{dark ? (
				<LightModeRoundedIcon fontSize="small" />
			) : (
				<DarkModeRoundedIcon fontSize="small" />
			)}
		</IconButton>
	);
}
