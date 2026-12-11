"use client";

import Link from "next/link";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/editor-ui/dropdown-menu";
import { Button } from "@/components/editor-ui/button";
import { LogOut, FolderKanban, Sparkles, User as UserIcon } from "lucide-react";

export function UserAccountMenu() {
	const { user, loading, signOut } = useAuth();

	if (loading) {
		return (
			<div className="h-8 w-8 rounded-full bg-muted/60 animate-pulse" />
		);
	}

	if (!user) {
		return (
			<Link
				href="/sign-in"
				className="border-border hover:bg-accent inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors"
			>
				Sign in
			</Link>
		);
	}

	const displayName =
		[user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
		user.email.split("@")[0];
	const initials = displayName
		.split(/\s+/)
		.slice(0, 2)
		.map((part) => part[0]?.toUpperCase() || "")
		.join("") || "U";

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					type="button"
					variant="outline"
					size="sm"
					data-testid="user-account-menu"
					className="h-8 gap-2 rounded-full pl-1.5 pr-3 text-xs"
				>
					<span className="bg-primary/20 text-foreground flex size-5 items-center justify-center rounded-full text-[10px] font-semibold">
						{initials}
					</span>
					<span className="hidden max-w-[120px] truncate sm:inline">
						{displayName}
					</span>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-56">
				<DropdownMenuLabel className="font-normal">
					<div className="flex flex-col space-y-0.5">
						<p className="text-xs font-medium leading-none">{displayName}</p>
						<p className="text-[11px] text-muted-foreground truncate">
							{user.email}
						</p>
					</div>
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuItem asChild>
					<Link href="/projects" className="flex items-center gap-2 cursor-pointer">
						<FolderKanban className="size-3.5" />
						<span>Your projects</span>
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem asChild>
					<Link href="/onboarding" className="flex items-center gap-2 cursor-pointer">
						<Sparkles className="size-3.5 text-primary" />
						<span>Personal editing style</span>
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem disabled className="flex items-center gap-2 text-xs">
					<UserIcon className="size-3.5" />
					<span className="truncate font-mono text-[10px]">
						{user.id}
					</span>
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem
					onClick={() => void signOut({ returnTo: "/sign-in" })}
					className="flex items-center gap-2 text-red-600 focus:text-red-600 cursor-pointer"
				>
					<LogOut className="size-3.5" />
					<span>Sign out</span>
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
