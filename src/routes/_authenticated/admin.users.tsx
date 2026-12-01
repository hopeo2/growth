import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";

import {
	Alert,
	Badge,
	Button,
	Card,
	CardHeader,
	DataTable,
	Input,
	PageHeader,
	PageStack,
} from "@/components/ui";
import { applyUserActionFn, listAllUsersFn } from "@/functions/admin.functions";
import { statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useTimeZone } from "@/lib/timezone-react";
import { useMutationAction } from "@/lib/use-mutation";
import { formatDateTime } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/admin/users")({
	validateSearch: (search: Record<string, unknown>): { q?: string } => ({
		q: typeof search.q === "string" ? search.q : undefined,
	}),
	loaderDeps: ({ search }) => ({ q: search.q }),
	loader: ({ deps }) =>
		listAllUsersFn({ data: { query: deps.q || undefined } }),
	component: AdminUsersPage,
});

function AdminUsersPage() {
	const users = Route.useLoaderData();
	const search = Route.useSearch();
	const navigate = useNavigate();
	const applyAction = useServerFn(applyUserActionFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();
	const [query, setQuery] = useState(search.q ?? "");

	function handleSearch(event: FormEvent) {
		event.preventDefault();
		navigate({ to: "/admin/users", search: { q: query } });
	}

	return (
		<PageStack>
			<PageHeader
				title={t("nav.users")}
				description={t({
					fa: "حساب‌های کاربران را معلق کنید یا دسترسی مدیر بدهید.",
					en: "Suspend accounts or grant administrator access.",
				})}
				action={
					<form onSubmit={handleSearch}>
						<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
							<Box sx={{ width: 220 }}>
								<Input
									value={query}
									onChange={(event) => setQuery(event.target.value)}
									placeholder={t({
										fa: "جستجوی ایمیل یا نام",
										en: "Search email or name",
									})}
								/>
							</Box>
							<Button type="submit" variant="outline">
								{t({ fa: "جستجو", en: "Search" })}
							</Button>
						</Stack>
					</form>
				}
			/>

			{error ? <Alert>{error}</Alert> : null}

			<Card>
				<CardHeader
					title={t(
						{ fa: "{count} کاربر", en: "{count} user(s)" },
						{ count: users.length },
					)}
				/>
				<DataTable
					rows={users}
					getRowKey={(user) => user.id}
					columns={[
						{
							key: "user",
							header: t({ fa: "کاربر", en: "User" }),
							render: (user) => (
								<Stack spacing={0.25}>
									<Typography variant="body2" sx={{ fontWeight: 600 }}>
										{user.email}
									</Typography>
									{user.displayName ? (
										<Typography variant="caption" color="text.secondary">
											{user.displayName}
										</Typography>
									) : null}
								</Stack>
							),
						},
						{
							key: "role",
							header: t({ fa: "نقش", en: "Role" }),
							render: (user) => (
								<Badge variant={user.role}>{t(statusText(user.role))}</Badge>
							),
						},
						{
							key: "status",
							header: t({ fa: "وضعیت", en: "Status" }),
							render: (user) => (
								<Badge variant={user.status}>
									{t(statusText(user.status))}
								</Badge>
							),
						},
						{
							key: "accounts",
							header: t({ fa: "حساب‌ها", en: "Accounts" }),
							render: (user) => user.accountCount,
						},
						{
							key: "joined",
							header: t({ fa: "تاریخ عضویت", en: "Joined" }),
							render: (user) => (
								<Typography variant="body2" color="text.secondary">
									{formatDateTime(user.createdAt, lang, timeZone)}
								</Typography>
							),
						},
						{
							key: "actions",
							header: t({ fa: "اقدامات", en: "Actions" }),
							align: "right",
							render: (user) => (
								<Stack
									direction="row"
									spacing={1}
									sx={{ justifyContent: "flex-end", flexWrap: "wrap" }}
								>
									{user.status === "active" ? (
										<Button
											size="sm"
											variant="outline"
											disabled={pending}
											onClick={() =>
												run(() =>
													applyAction({
														data: { userId: user.id, action: "suspend" },
													}),
												)
											}
										>
											{t({ fa: "تعلیق", en: "Suspend" })}
										</Button>
									) : (
										<Button
											size="sm"
											variant="outline"
											disabled={pending}
											onClick={() =>
												run(() =>
													applyAction({
														data: { userId: user.id, action: "activate" },
													}),
												)
											}
										>
											{t({ fa: "فعال‌سازی", en: "Activate" })}
										</Button>
									)}
									{user.role === "admin" ? (
										<Button
											size="sm"
											variant="ghost"
											disabled={pending}
											onClick={() =>
												run(() =>
													applyAction({
														data: { userId: user.id, action: "demote" },
													}),
												)
											}
										>
											{t({ fa: "حذف نقش مدیر", en: "Demote" })}
										</Button>
									) : (
										<Button
											size="sm"
											variant="ghost"
											disabled={pending}
											onClick={() =>
												run(() =>
													applyAction({
														data: { userId: user.id, action: "promote" },
													}),
												)
											}
										>
											{t({ fa: "ارتقا به مدیر", en: "Make admin" })}
										</Button>
									)}
								</Stack>
							),
						},
					]}
				/>
			</Card>
		</PageStack>
	);
}
