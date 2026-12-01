import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";

import {
	Alert,
	Button,
	Card,
	CardBody,
	CardHeader,
	Checkbox,
	Field,
	Grid,
	Input,
	PageHeader,
	PageStack,
} from "@/components/ui";
import {
	getServiceSettingsFn,
	updateServiceSettingsFn,
} from "@/functions/admin.functions";
import { useI18n } from "@/lib/i18n-react";
import { useTimeZone } from "@/lib/timezone-react";
import { useMutationAction } from "@/lib/use-mutation";
import { formatDateTime } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/admin/services")({
	loader: () => getServiceSettingsFn(),
	component: AdminServicesPage,
});

function AdminServicesPage() {
	const settings = Route.useLoaderData();
	const saveSettings = useServerFn(updateServiceSettingsFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();
	const [saved, setSaved] = useState(false);
	const [form, setForm] = useState({
		workerEnabled: settings.workerEnabled,
		maintenanceMode: settings.maintenanceMode,
		registrationOpen: settings.registrationOpen,
		maxAccountsPerUser: settings.maxAccountsPerUser,
		defaultLikesPerDay: settings.defaultLikesPerDay,
		defaultFollowsPerDay: settings.defaultFollowsPerDay,
		defaultUnfollowsPerDay: settings.defaultUnfollowsPerDay,
		defaultCommentsPerDay: settings.defaultCommentsPerDay,
	});

	const patch = (values: Partial<typeof form>) =>
		setForm((current) => ({ ...current, ...values }));

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		setSaved(false);
		const ok = await run(() => saveSettings({ data: form }));
		setSaved(ok);
	}

	return (
		<form onSubmit={handleSubmit}>
			<PageStack>
				<PageHeader
					title={t({ fa: "تنظیمات سرویس", en: "Service settings" })}
					description={t({
						fa: "کلیدهای سراسری و پیش‌فرض‌های پلتفرم.",
						en: "Global switches and defaults for the platform.",
					})}
					action={
						<Button type="submit" loading={pending}>
							{t("common.save")}
						</Button>
					}
				/>

				{error ? <Alert>{error}</Alert> : null}
				{saved ? (
					<Alert tone="success">
						{t({
							fa: "تنظیمات سرویس ذخیره شد.",
							en: "Service settings saved.",
						})}
					</Alert>
				) : null}

				<Card>
					<CardHeader title={t({ fa: "کلیدها", en: "Switches" })} />
					<CardBody>
						<Stack spacing={1.5}>
							<Checkbox
								label={t({
									fa: "صف ورکر فعال است (ورکرها می‌توانند کار بردارند)",
									en: "Worker queue enabled (workers may claim jobs)",
								})}
								checked={form.workerEnabled}
								onChange={(event) =>
									patch({ workerEnabled: event.target.checked })
								}
							/>
							<Checkbox
								label={t({ fa: "حالت تعمیرات", en: "Maintenance mode" })}
								checked={form.maintenanceMode}
								onChange={(event) =>
									patch({ maintenanceMode: event.target.checked })
								}
							/>
							<Checkbox
								label={t({ fa: "ثبت‌نام باز است", en: "Registration open" })}
								checked={form.registrationOpen}
								onChange={(event) =>
									patch({ registrationOpen: event.target.checked })
								}
							/>
						</Stack>
					</CardBody>
				</Card>

				<Card>
					<CardHeader
						title={t({ fa: "محدودیت‌ها و پیش‌فرض‌ها", en: "Limits & defaults" })}
						description={t({
							fa: "زمانی اعمال می‌شود که کاربر حساب جدیدی اضافه کند.",
							en: "Applied when a user adds a new account.",
						})}
					/>
					<CardBody>
						<Grid columns={3}>
							<Field
								label={t({
									fa: "حداکثر حساب برای هر کاربر",
									en: "Max accounts per user",
								})}
								hint={t({ fa: "۰ = بدون محدودیت", en: "0 = unlimited" })}
							>
								<Input
									type="number"
									min={0}
									value={form.maxAccountsPerUser}
									onChange={(event) =>
										patch({ maxAccountsPerUser: Number(event.target.value) })
									}
								/>
							</Field>
							<Field
								label={t({
									fa: "پیش‌فرض پسند در روز",
									en: "Default likes / day",
								})}
							>
								<Input
									type="number"
									min={0}
									value={form.defaultLikesPerDay}
									onChange={(event) =>
										patch({ defaultLikesPerDay: Number(event.target.value) })
									}
								/>
							</Field>
							<Field
								label={t({
									fa: "پیش‌فرض دنبال‌کردن در روز",
									en: "Default follows / day",
								})}
							>
								<Input
									type="number"
									min={0}
									value={form.defaultFollowsPerDay}
									onChange={(event) =>
										patch({ defaultFollowsPerDay: Number(event.target.value) })
									}
								/>
							</Field>
							<Field
								label={t({
									fa: "پیش‌فرض لغو دنبال‌کردن در روز",
									en: "Default unfollows / day",
								})}
							>
								<Input
									type="number"
									min={0}
									value={form.defaultUnfollowsPerDay}
									onChange={(event) =>
										patch({
											defaultUnfollowsPerDay: Number(event.target.value),
										})
									}
								/>
							</Field>
							<Field
								label={t({
									fa: "پیش‌فرض نظر در روز",
									en: "Default comments / day",
								})}
							>
								<Input
									type="number"
									min={0}
									value={form.defaultCommentsPerDay}
									onChange={(event) =>
										patch({ defaultCommentsPerDay: Number(event.target.value) })
									}
								/>
							</Field>
						</Grid>
					</CardBody>
				</Card>

				<Stack
					direction="row"
					sx={{ justifyContent: "space-between", alignItems: "center", gap: 2 }}
				>
					<Typography variant="caption" color="text.secondary">
						{t(
							{ fa: "آخرین به‌روزرسانی {date}", en: "Last updated {date}" },
							{ date: formatDateTime(settings.updatedAt, lang, timeZone) },
						)}
					</Typography>
					<Box>
						<Button type="submit" loading={pending}>
							{t("common.save")}
						</Button>
					</Box>
				</Stack>
			</PageStack>
		</form>
	);
}
