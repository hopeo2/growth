import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";

import { AccountPicker } from "@/components/account-picker";
import {
	Alert,
	Badge,
	Button,
	Card,
	CardBody,
	CardHeader,
	EmptyState,
	Field,
	Input,
	PageHeader,
	Select,
} from "@/components/ui";
import type { Target } from "@/db";
import { listAccountsFn } from "@/functions/accounts.functions";
import {
	addTargetFn,
	listTargetsFn,
	removeTargetFn,
	toggleTargetFn,
} from "@/functions/targets.functions";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";
import type { AccountSummary } from "@/server/accounts.server";

export const Route = createFileRoute("/_authenticated/targets")({
	validateSearch: (search: Record<string, unknown>): { account?: string } => ({
		account: typeof search.account === "string" ? search.account : undefined,
	}),
	loaderDeps: ({ search }) => ({ account: search.account }),
	loader: async ({ deps }) => {
		const accounts = await listAccountsFn();
		const accountId =
			deps.account && accounts.some((account) => account.id === deps.account)
				? deps.account
				: accounts[0]?.id;
		const targets = accountId
			? await listTargetsFn({ data: { accountId } })
			: [];
		return { accounts, accountId, targets };
	},
	component: TargetsPage,
});

type TargetKind = "hashtag" | "username" | "location";

function TargetsPage() {
	const { accounts, accountId, targets } = Route.useLoaderData();
	const navigate = useNavigate();
	const { t } = useI18n();

	if (!accountId) {
		return (
			<div className="space-y-6">
				<PageHeader title={t("nav.targets")} />
				<Card>
					<EmptyState
						title={t({
							fa: "اولین حساب را اضافه کنید",
							en: "Add an account first",
						})}
						description={t({
							fa: "هشتگ‌ها و مخاطبان برای هر حساب جداگانه تنظیم می‌شوند.",
							en: "Hashtags and audiences are configured per account.",
						})}
					/>
				</Card>
			</div>
		);
	}

	return (
		<TargetsManager
			key={accountId}
			accounts={accounts}
			accountId={accountId}
			targets={targets}
			onAccountChange={(next) =>
				navigate({ to: "/targets", search: { account: next } })
			}
		/>
	);
}

function TargetsManager({
	accounts,
	accountId,
	targets,
	onAccountChange,
}: {
	accounts: AccountSummary[];
	accountId: string;
	targets: Target[];
	onAccountChange: (accountId: string) => void;
}) {
	const addTarget = useServerFn(addTargetFn);
	const removeTarget = useServerFn(removeTargetFn);
	const toggleTarget = useServerFn(toggleTargetFn);
	const { pending, error, run } = useMutationAction();
	const { t } = useI18n();

	const [kind, setKind] = useState<TargetKind>("hashtag");
	const [value, setValue] = useState("");
	const [bulk, setBulk] = useState("");

	const kindLabels: Record<TargetKind, string> = {
		hashtag: t({ fa: "هشتگ‌ها", en: "Hashtags" }),
		username: t({ fa: "مخاطبان (کاربران)", en: "Audience (users)" }),
		location: t({ fa: "مکان‌ها", en: "Locations" }),
	};

	const kindSingular: Record<TargetKind, string> = {
		hashtag: t({ fa: "هشتگ", en: "hashtag" }),
		username: t({ fa: "کاربر", en: "user" }),
		location: t({ fa: "مکان", en: "location" }),
	};

	async function handleAdd(event: FormEvent) {
		event.preventDefault();
		const ok = await run(() => addTarget({ data: { accountId, kind, value } }));
		if (ok) setValue("");
	}

	async function handleBulkAdd() {
		const entries = bulk
			.split(/[\n,]/)
			.map((entry) => entry.replace(/^#+/, "").trim())
			.filter(Boolean);
		if (entries.length === 0) return;
		const ok = await run(async () => {
			for (const entry of entries) {
				await addTarget({ data: { accountId, kind: "hashtag", value: entry } });
			}
		});
		if (ok) setBulk("");
	}

	const grouped: Record<TargetKind, Target[]> = {
		hashtag: targets.filter((target) => target.kind === "hashtag"),
		username: targets.filter((target) => target.kind === "username"),
		location: targets.filter((target) => target.kind === "location"),
	};

	const username =
		accounts.find((account) => account.id === accountId)?.username ?? "";

	return (
		<div className="space-y-6">
			<PageHeader
				title={t("nav.targets")}
				description={t(
					{
						fa: "هشتگ‌ها و مخاطبان برای @{username}",
						en: "Hashtags and audiences for @{username}",
					},
					{ username },
				)}
				action={
					<AccountPicker
						accounts={accounts}
						value={accountId}
						onChange={onAccountChange}
					/>
				}
			/>

			{error ? <Alert>{error}</Alert> : null}

			<Card>
				<CardHeader
					title={t({ fa: "افزودن هدف", en: "Add a target" })}
					description={t({
						fa: "هشتگ‌ها پسندیدن/دنبال‌کردن را هدایت می‌کنند؛ کاربران فعالیت تعامل را فعال می‌کنند.",
						en: "Hashtags drive likes/follows; users power the interact activity.",
					})}
				/>
				<CardBody className="space-y-5">
					<form onSubmit={handleAdd} className="flex flex-wrap items-end gap-3">
						<Field label={t({ fa: "نوع", en: "Type" })}>
							<Select
								value={kind}
								onChange={(event) => setKind(event.target.value as TargetKind)}
							>
								<option value="hashtag">
									{t({ fa: "هشتگ", en: "Hashtag" })}
								</option>
								<option value="username">
									{t({ fa: "کاربر", en: "User" })}
								</option>
								<option value="location">
									{t({ fa: "مکان", en: "Location" })}
								</option>
							</Select>
						</Field>
						<Field
							label={t({ fa: "مقدار", en: "Value" })}
							className="min-w-56 flex-1"
						>
							<Input
								required
								dir="ltr"
								value={value}
								onChange={(event) => setValue(event.target.value)}
								placeholder={
									kind === "hashtag"
										? "coffeelover"
										: kind === "username"
											? "some.creator"
											: "berlin"
								}
							/>
						</Field>
						<Button type="submit" loading={pending}>
							{t({ fa: "افزودن هدف", en: "Add target" })}
						</Button>
					</form>

					<div className="border-t border-zinc-100 pt-4">
						<Field
							label={t({ fa: "افزودن گروهی هشتگ", en: "Bulk add hashtags" })}
							hint={t({
								fa: "هر خط یک مورد یا جداشده با کاما",
								en: "One per line or comma separated",
							})}
						>
							<textarea
								dir="ltr"
								className="min-h-20 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
								value={bulk}
								onChange={(event) => setBulk(event.target.value)}
								placeholder={"coffee\nspecialtycoffee\ncafevibes"}
							/>
						</Field>
						<div className="mt-3">
							<Button
								type="button"
								variant="outline"
								onClick={handleBulkAdd}
								loading={pending}
							>
								{t({ fa: "افزودن هشتگ‌ها", en: "Add hashtags" })}
							</Button>
						</div>
					</div>
				</CardBody>
			</Card>

			{(Object.keys(grouped) as TargetKind[]).map((groupKind) => (
				<Card key={groupKind}>
					<CardHeader
						title={kindLabels[groupKind]}
						description={t(
							{ fa: "{count} هدف", en: "{count} target(s)" },
							{ count: grouped[groupKind].length },
						)}
					/>
					<CardBody>
						{grouped[groupKind].length === 0 ? (
							<p className="text-sm text-zinc-500">
								{t(
									{
										fa: "هنوز هدفی از نوع {kind} نیست.",
										en: "No {kind} targets yet.",
									},
									{ kind: kindSingular[groupKind] },
								)}
							</p>
						) : (
							<div className="flex flex-wrap gap-2">
								{grouped[groupKind].map((target) => (
									<span
										key={target.id}
										className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 py-1 pe-1 ps-3 text-sm"
									>
										<span
											dir={target.kind === "hashtag" ? "ltr" : undefined}
											className={
												target.enabled
													? "text-zinc-800"
													: "text-zinc-400 line-through"
											}
										>
											{target.kind === "hashtag"
												? `#${target.value}`
												: target.value}
										</span>
										{!target.enabled ? (
											<Badge variant="paused">
												{t({ fa: "خاموش", en: "off" })}
											</Badge>
										) : null}
										<button
											type="button"
											onClick={() =>
												run(() =>
													toggleTarget({
														data: {
															accountId,
															targetId: target.id,
															enabled: !target.enabled,
														},
													}),
												)
											}
											className="rounded-md px-2 py-0.5 text-xs text-zinc-500 hover:bg-zinc-200"
										>
											{target.enabled
												? t({ fa: "غیرفعال", en: "Disable" })
												: t({ fa: "فعال", en: "Enable" })}
										</button>
										<button
											type="button"
											onClick={() =>
												run(() =>
													removeTarget({
														data: { accountId, targetId: target.id },
													}),
												)
											}
											className="rounded-md px-2 py-0.5 text-xs text-red-600 hover:bg-red-50"
										>
											{t({ fa: "حذف", en: "Remove" })}
										</button>
									</span>
								))}
							</div>
						)}
					</CardBody>
				</Card>
			))}
		</div>
	);
}
