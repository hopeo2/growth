import AdminPanelSettingsRoundedIcon from "@mui/icons-material/AdminPanelSettingsRounded";
import DashboardRoundedIcon from "@mui/icons-material/DashboardRounded";
import GroupRoundedIcon from "@mui/icons-material/GroupRounded";
import InsightsRoundedIcon from "@mui/icons-material/InsightsRounded";
import LogoutRoundedIcon from "@mui/icons-material/LogoutRounded";
import MenuRoundedIcon from "@mui/icons-material/MenuRounded";
import PeopleRoundedIcon from "@mui/icons-material/PeopleRounded";
import ReceiptLongRoundedIcon from "@mui/icons-material/ReceiptLongRounded";
import SettingsSuggestRoundedIcon from "@mui/icons-material/SettingsSuggestRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import TrackChangesRoundedIcon from "@mui/icons-material/TrackChangesRounded";
import TuneRoundedIcon from "@mui/icons-material/TuneRounded";
import WorkRoundedIcon from "@mui/icons-material/WorkRounded";
import AppBar from "@mui/material/AppBar";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Stack from "@mui/material/Stack";
import { useTheme } from "@mui/material/styles";
import Toolbar from "@mui/material/Toolbar";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { signOutFn } from "@/lib/auth.functions";
import type { SessionUser } from "@/lib/auth.server";
import { LanguageToggle, useI18n } from "@/lib/i18n-react";
import { ThemeModeToggle } from "@/lib/theme-mode-react";
import { initials } from "@/lib/utils";

interface NavItem {
	to: string;
	labelKey: string;
	icon: ReactNode;
	adminOnly?: boolean;
}

const PRIMARY_NAV: NavItem[] = [
	{
		to: "/dashboard",
		labelKey: "nav.dashboard",
		icon: <DashboardRoundedIcon />,
	},
	{ to: "/accounts", labelKey: "nav.accounts", icon: <PeopleRoundedIcon /> },
	{ to: "/settings", labelKey: "nav.settings", icon: <TuneRoundedIcon /> },
	{
		to: "/targets",
		labelKey: "nav.targets",
		icon: <TrackChangesRoundedIcon />,
	},
	{
		to: "/analytics",
		labelKey: "nav.analytics",
		icon: <InsightsRoundedIcon />,
	},
	{ to: "/logs", labelKey: "nav.logs", icon: <ReceiptLongRoundedIcon /> },
];

const ADMIN_NAV: NavItem[] = [
	{
		to: "/admin",
		labelKey: "nav.overview",
		icon: <AdminPanelSettingsRoundedIcon />,
		adminOnly: true,
	},
	{
		to: "/admin/users",
		labelKey: "nav.users",
		icon: <GroupRoundedIcon />,
		adminOnly: true,
	},
	{
		to: "/admin/accounts",
		labelKey: "nav.accounts",
		icon: <StorageRoundedIcon />,
		adminOnly: true,
	},
	{
		to: "/admin/jobs",
		labelKey: "nav.jobs",
		icon: <WorkRoundedIcon />,
		adminOnly: true,
	},
	{
		to: "/admin/services",
		labelKey: "nav.services",
		icon: <SettingsSuggestRoundedIcon />,
		adminOnly: true,
	},
];

function NavLink({
	item,
	active,
	onNavigate,
}: {
	item: NavItem;
	active: boolean;
	onNavigate?: () => void;
}) {
	const { t } = useI18n();
	return (
		<ListItemButton
			component={Link}
			to={item.to}
			onClick={onNavigate}
			selected={active}
			sx={(theme) => ({
				mb: 0.25,
				"&.Mui-selected": {
					bgcolor:
						theme.palette.mode === "dark"
							? "rgba(129, 140, 248, 0.16)"
							: "rgba(79, 70, 229, 0.10)",
					color:
						theme.palette.mode === "dark" ? "primary.light" : "primary.dark",
					"& .MuiListItemIcon-root": { color: "primary.main" },
					"&:hover": {
						bgcolor:
							theme.palette.mode === "dark"
								? "rgba(129, 140, 248, 0.22)"
								: "rgba(79, 70, 229, 0.14)",
					},
				},
			})}
		>
			<ListItemIcon sx={{ minWidth: 38, color: "text.secondary" }}>
				{item.icon}
			</ListItemIcon>
			<ListItemText
				primary={t(item.labelKey)}
				slotProps={{ primary: { sx: { fontSize: 14, fontWeight: 600 } } }}
			/>
		</ListItemButton>
	);
}

function SidebarContent({
	session,
	onNavigate,
}: {
	session: SessionUser;
	onNavigate?: () => void;
}) {
	const { t } = useI18n();
	const router = useRouter();
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});
	const isActive = (to: string) =>
		to === "/admin" ? pathname === "/admin" : pathname.startsWith(to);

	async function handleLogout() {
		await signOutFn();
		await router.invalidate();
		await router.navigate({ to: "/login" });
	}

	return (
		<Stack sx={{ height: "100%" }}>
			<Stack
				direction="row"
				spacing={1.25}
				component={Link}
				to="/dashboard"
				onClick={onNavigate}
				sx={{
					alignItems: "center",
					px: 2.5,
					py: 2.5,
					textDecoration: "none",
					color: "inherit",
				}}
			>
				<Avatar
					variant="rounded"
					sx={{
						width: 36,
						height: 36,
						background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)",
						fontWeight: 800,
					}}
				>
					G
				</Avatar>
				<Box>
					<Typography variant="subtitle1" sx={{ lineHeight: 1.1 }}>
						Growly
					</Typography>
					<Typography variant="caption" color="text.secondary">
						{t({ fa: "رشد هوشمند اینستاگرام", en: "Instagram growth" })}
					</Typography>
				</Box>
			</Stack>

			<Divider />

			<List sx={{ px: 1.5, py: 1.5, flex: 1, overflowY: "auto" }}>
				{PRIMARY_NAV.map((item) => (
					<NavLink
						key={item.to}
						item={item}
						active={isActive(item.to)}
						onNavigate={onNavigate}
					/>
				))}

				{session.role === "admin" ? (
					<>
						<Typography
							variant="caption"
							sx={{
								display: "block",
								mt: 2.5,
								mb: 0.5,
								px: 1.5,
								fontWeight: 700,
								letterSpacing: "0.08em",
								textTransform: "uppercase",
								color: "text.secondary",
							}}
						>
							{t("nav.administration")}
						</Typography>
						{ADMIN_NAV.map((item) => (
							<NavLink
								key={item.to}
								item={item}
								active={isActive(item.to)}
								onNavigate={onNavigate}
							/>
						))}
					</>
				) : null}
			</List>

			<Divider />

			<Stack spacing={1.25} sx={{ p: 1.5 }}>
				<Stack
					direction="row"
					spacing={1.25}
					sx={{ alignItems: "center", px: 1, py: 0.5 }}
				>
					<Avatar
						sx={{
							width: 36,
							height: 36,
							bgcolor: "rgba(79, 70, 229, 0.12)",
							color: "primary.dark",
							fontSize: 12,
							fontWeight: 800,
						}}
					>
						{initials(session.displayName ?? session.email)}
					</Avatar>
					<Box sx={{ minWidth: 0 }}>
						<Typography variant="body2" noWrap sx={{ fontWeight: 650 }}>
							{session.displayName ?? session.email}
						</Typography>
						<Typography variant="caption" color="text.secondary" noWrap>
							{session.role === "admin"
								? t("common.administrator")
								: t("common.member")}
						</Typography>
					</Box>
				</Stack>
				<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
					<Button
						fullWidth
						variant="text"
						color="secondary"
						startIcon={<LogoutRoundedIcon />}
						onClick={handleLogout}
						sx={{ justifyContent: "flex-start" }}
					>
						{t("nav.logout")}
					</Button>
					<LanguageToggle />
					<ThemeModeToggle />
				</Stack>
			</Stack>
		</Stack>
	);
}

export function AppShell({
	session,
	children,
}: {
	session: SessionUser;
	children: ReactNode;
}) {
	const theme = useTheme();
	const desktop = useMediaQuery(theme.breakpoints.up("lg"));
	const { t, dir } = useI18n();
	const [mobileOpen, setMobileOpen] = useState(false);
	// MUI's Drawer places the paper with physical left/right values and does
	// not mirror the anchor for RTL on its own, so pick the side explicitly.
	const drawerAnchor = dir === "rtl" ? "right" : "left";

	return (
		<Box
			sx={{
				display: "flex",
				minHeight: "100vh",
				bgcolor: "background.default",
			}}
		>
			<Drawer
				variant="permanent"
				open
				anchor={drawerAnchor}
				sx={{
					display: { xs: "none", lg: "block" },
					width: 268,
					flexShrink: 0,
					"& .MuiDrawer-paper": {
						width: 268,
						boxSizing: "border-box",
						borderInlineEnd: "1px solid",
						borderColor: "divider",
					},
				}}
			>
				<SidebarContent session={session} />
			</Drawer>

			<Drawer
				variant="temporary"
				open={mobileOpen && !desktop}
				onClose={() => setMobileOpen(false)}
				anchor={drawerAnchor}
				ModalProps={{ keepMounted: true }}
				sx={{
					display: { xs: "block", lg: "none" },
					"& .MuiDrawer-paper": { width: 280, boxSizing: "border-box" },
				}}
			>
				<SidebarContent
					session={session}
					onNavigate={() => setMobileOpen(false)}
				/>
			</Drawer>

			<Box
				sx={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}
			>
				<AppBar
					position="sticky"
					color="inherit"
					elevation={0}
					sx={(theme) => ({
						display: { xs: "block", lg: "none" },
						borderBottom: 1,
						borderColor: "divider",
						backdropFilter: "blur(12px)",
						backgroundColor:
							theme.palette.mode === "dark"
								? "rgba(21, 21, 31, 0.86)"
								: "rgba(255, 255, 255, 0.86)",
					})}
				>
					<Toolbar sx={{ gap: 1 }}>
						<IconButton
							edge={dir === "rtl" ? "end" : "start"}
							onClick={() => setMobileOpen(true)}
							aria-label={t("nav.openNavigation")}
						>
							<MenuRoundedIcon />
						</IconButton>
						<Typography variant="subtitle1" sx={{ flex: 1 }}>
							Growly
						</Typography>
						<LanguageToggle />
						<ThemeModeToggle />
					</Toolbar>
				</AppBar>

				<Box
					component="main"
					sx={{
						width: "100%",
						maxWidth: 1180,
						mx: "auto",
						px: { xs: 2, sm: 3, lg: 4 },
						py: { xs: 2.5, lg: 4 },
					}}
				>
					{children}
				</Box>
			</Box>
		</Box>
	);
}
