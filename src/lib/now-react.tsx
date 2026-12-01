import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";

const NowContext = createContext<number | null>(null);

/**
 * Provides one "current time" (epoch ms) to the whole tree.
 *
 * The server seeds it so the first client render matches the server-rendered
 * markup (no hydration mismatch); after hydration it switches to the live
 * clock so relative timestamps stay reasonably fresh.
 */
export function NowProvider({
	initialNow,
	children,
}: {
	initialNow: number;
	children: ReactNode;
}) {
	const [now, setNow] = useState(initialNow);

	useEffect(() => {
		const tick = () => setNow(Date.now());
		tick();
		const id = setInterval(tick, 60_000);
		return () => clearInterval(id);
	}, []);

	return <NowContext.Provider value={now}>{children}</NowContext.Provider>;
}

export function useNow(): number {
	const value = useContext(NowContext);
	if (value === null) {
		throw new Error("useNow must be used inside <NowProvider>");
	}
	return value;
}
