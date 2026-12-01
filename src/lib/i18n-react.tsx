import TranslateRoundedIcon from "@mui/icons-material/TranslateRounded";
import Button from "@mui/material/Button";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";

import {
	DEFAULT_LANG,
	dirFor,
	LANGUAGE_COOKIE,
	type Lang,
	type Translation,
	type TranslationVars,
	translate,
} from "@/lib/i18n";

interface I18nValue {
	lang: Lang;
	dir: "rtl" | "ltr";
	setLang: (lang: Lang) => void;
	toggleLang: () => void;
	t: (value: Translation, vars?: TranslationVars) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

function applyDocumentLanguage(lang: Lang) {
	if (typeof document === "undefined") return;
	document.documentElement.lang = lang;
	document.documentElement.dir = dirFor(lang);
}

export function LanguageProvider({
	initialLang = DEFAULT_LANG,
	children,
}: {
	initialLang?: Lang;
	children: ReactNode;
}) {
	const [lang, setLangState] = useState<Lang>(initialLang);

	useEffect(() => {
		applyDocumentLanguage(lang);
	}, [lang]);

	const setLang = useCallback((next: Lang) => {
		setLangState(next);
		applyDocumentLanguage(next);
		if (typeof document !== "undefined") {
			// A plain (non-httpOnly) cookie so the server can render the right
			// language on the next full page load.
			document.cookie = `${LANGUAGE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
		}
	}, []);

	const value = useMemo<I18nValue>(
		() => ({
			lang,
			dir: dirFor(lang),
			setLang,
			toggleLang: () => setLang(lang === "fa" ? "en" : "fa"),
			t: (translation, vars) => translate(lang, translation, vars),
		}),
		[lang, setLang],
	);

	return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
	const value = useContext(I18nContext);
	if (!value) {
		throw new Error("useI18n must be used inside <LanguageProvider>");
	}
	return value;
}

/**
 * Small navbar button that flips between Persian and English.
 * The label always shows the language you would switch *to*.
 */
export function LanguageToggle({ className }: { className?: string }) {
	const { lang, toggleLang, t } = useI18n();
	return (
		<Button
			type="button"
			onClick={toggleLang}
			aria-label={t({ fa: "تغییر زبان", en: "Change language" })}
			title={t({ fa: "تغییر زبان", en: "Change language" })}
			className={className}
			size="small"
			variant="outlined"
			color="secondary"
			startIcon={<TranslateRoundedIcon fontSize="small" />}
			sx={{ whiteSpace: "nowrap" }}
		>
			{lang === "fa" ? "English" : "فارسی"}
		</Button>
	);
}
