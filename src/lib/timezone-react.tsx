import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";

import { DEFAULT_TIMEZONE, isTimeZone, TIMEZONE_COOKIE } from "@/lib/timezone";

interface TimeZoneValue {
	timeZone: string;
	setTimeZone: (timeZone: string) => void;
}

const TimeZoneContext = createContext<TimeZoneValue | null>(null);

function detectTimeZone(): string | null {
	if (typeof Intl === "undefined") return null;
	const value = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return isTimeZone(value) ? value : null;
}

function persistTimeZone(timeZone: string) {
	if (typeof document === "undefined") return;
	// A plain (non-httpOnly) cookie so the server renders the same zone on the
	// next full page load.
	document.cookie = `${TIMEZONE_COOKIE}=${timeZone}; path=/; max-age=31536000; samesite=lax`;
}

export function TimeZoneProvider({
	initialTimeZone = DEFAULT_TIMEZONE,
	children,
}: {
	initialTimeZone?: string;
	children: ReactNode;
}) {
	const [timeZone, setTimeZoneState] = useState(initialTimeZone);

	const setTimeZone = useCallback((next: string) => {
		if (!isTimeZone(next)) return;
		setTimeZoneState(next);
		persistTimeZone(next);
	}, []);

	useEffect(() => {
		// On the first visit there is no cookie yet, so adopt the browser zone
		// and remember it. This runs after hydration, so the server-rendered
		// markup (which used `initialTimeZone`) is left untouched.
		const detected = detectTimeZone();
		if (!detected) return;
		setTimeZoneState((current) => (current === detected ? current : detected));
		persistTimeZone(detected);
	}, []);

	const value = useMemo<TimeZoneValue>(
		() => ({ timeZone, setTimeZone }),
		[timeZone, setTimeZone],
	);

	return (
		<TimeZoneContext.Provider value={value}>
			{children}
		</TimeZoneContext.Provider>
	);
}

export function useTimeZone(): TimeZoneValue {
	const value = useContext(TimeZoneContext);
	if (!value) {
		throw new Error("useTimeZone must be used inside <TimeZoneProvider>");
	}
	return value;
}
