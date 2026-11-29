import {
	createFileRoute,
	Link,
	redirect,
	useRouter,
} from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { Alert, Button, Field, Input } from "@/components/ui";
import { getPublicConfig, signUpFn } from "@/lib/auth.functions";
import { LanguageToggle, useI18n } from "@/lib/i18n-react";
import { errorMessage } from "@/lib/utils";

export const Route = createFileRoute("/signup")({
	loader: () => getPublicConfig(),
	beforeLoad: ({ context }) => {
		if (context.session) {
			throw redirect({ to: "/dashboard" });
		}
	},
	component: SignupPage,
});

function SignupPage() {
	const router = useRouter();
	const config = Route.useLoaderData();
	const { t } = useI18n();
	const [displayName, setDisplayName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		setError(null);
		setLoading(true);
		try {
			await signUpFn({ data: { email, password, displayName } });
			await router.invalidate();
			await router.navigate({ to: "/dashboard" });
		} catch (caught) {
			setError(errorMessage(caught));
		} finally {
			setLoading(false);
		}
	}

	return (
		<div className="relative flex min-h-screen items-center justify-center px-4 py-10">
			<div className="absolute end-4 top-4">
				<LanguageToggle />
			</div>
			<div className="w-full max-w-sm">
				<Link to="/" className="mb-6 flex items-center justify-center gap-2">
					<span className="flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">
						G
					</span>
					<span className="text-lg font-semibold">Growly</span>
				</Link>

				<div className="rounded-xl border border-zinc-200 bg-white p-6 shadow-sm">
					<h1 className="text-lg font-semibold">
						{t({ fa: "ساخت حساب کاربری", en: "Create your account" })}
					</h1>
					<p className="mt-1 text-sm text-zinc-500">
						{t({
							fa: "در چند دقیقه رشد خودکار اینستاگرام را شروع کنید.",
							en: "Start automating Instagram growth in a few minutes.",
						})}
					</p>

					{!config.registrationOpen ? (
						<div className="mt-5">
							<Alert tone="warning">
								{t({
									fa: "ثبت‌نام در حال حاضر بسته است. لطفاً بعداً دوباره تلاش کنید.",
									en: "Registration is currently closed. Please try again later.",
								})}
							</Alert>
						</div>
					) : (
						<form onSubmit={handleSubmit} className="mt-5 space-y-4">
							{error ? <Alert>{error}</Alert> : null}
							<Field label={t({ fa: "نام", en: "Name" })}>
								<Input
									required
									value={displayName}
									onChange={(event) => setDisplayName(event.target.value)}
									placeholder={t({
										fa: "نام و نام خانوادگی",
										en: "Jane Doe",
									})}
								/>
							</Field>
							<Field label={t({ fa: "ایمیل", en: "Email" })}>
								<Input
									type="email"
									required
									autoComplete="email"
									dir="ltr"
									value={email}
									onChange={(event) => setEmail(event.target.value)}
									placeholder="you@example.com"
								/>
							</Field>
							<Field
								label={t({ fa: "رمز عبور", en: "Password" })}
								hint={t({ fa: "حداقل ۸ کاراکتر", en: "At least 8 characters" })}
							>
								<Input
									type="password"
									required
									minLength={8}
									autoComplete="new-password"
									dir="ltr"
									value={password}
									onChange={(event) => setPassword(event.target.value)}
									placeholder="••••••••"
								/>
							</Field>
							<Button type="submit" loading={loading} className="w-full">
								{t({ fa: "ساخت حساب", en: "Create account" })}
							</Button>
						</form>
					)}

					<p className="mt-5 text-center text-sm text-zinc-500">
						{t({ fa: "قبلاً ثبت‌نام کرده‌اید؟", en: "Already registered?" })}{" "}
						<Link to="/login" className="font-medium text-indigo-600">
							{t({ fa: "ورود", en: "Log in" })}
						</Link>
					</p>
				</div>
			</div>
		</div>
	);
}
