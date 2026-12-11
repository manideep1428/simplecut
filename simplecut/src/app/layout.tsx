import type { Metadata } from "next";
import { Geist_Mono, IBM_Plex_Sans, Space_Grotesk } from "next/font/google";

import "./globals.css";
import { ConvexClientProvider } from "@/components/convex-client-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/editor-ui/tooltip";
import { APP_DESCRIPTION, APP_NAME } from "@/lib/brand";
import { isWorkOSServerConfigured } from "@/lib/workos-env";
import { cn } from "@/lib/utils";
import type { ComponentProps } from "react";

const spaceGroteskHeading = Space_Grotesk({
	subsets: ["latin"],
	variable: "--font-heading",
});

const ibmPlexSans = IBM_Plex_Sans({
	subsets: ["latin"],
	variable: "--font-sans",
});

const fontMono = Geist_Mono({
	subsets: ["latin"],
	variable: "--font-mono",
});

export const metadata: Metadata = {
	title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
	description: APP_DESCRIPTION,
	applicationName: APP_NAME,
	robots: { index: false, follow: false },
};

async function readInitialAuth(): Promise<{
	workosConfigured: boolean;
	initialAuth: ComponentProps<typeof ConvexClientProvider>["initialAuth"];
}> {
	const workosConfigured = isWorkOSServerConfigured();
	if (!workosConfigured) {
		return { workosConfigured: false, initialAuth: { user: null } };
	}
	try {
		const { withAuth } = await import("@workos-inc/authkit-nextjs");
		const auth = await withAuth();
		const { accessToken: _accessToken, ...rest } = auth;
		return { workosConfigured: true, initialAuth: rest };
	} catch {
		return { workosConfigured: true, initialAuth: undefined };
	}
}

export default async function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	const { workosConfigured, initialAuth } = await readInitialAuth();

	return (
		<html
			lang="en"
			suppressHydrationWarning
			className={cn(
				"antialiased",
				fontMono.variable,
				"font-sans",
				ibmPlexSans.variable,
				spaceGroteskHeading.variable,
			)}
		>
			<body>
				<ConvexClientProvider
					workosConfigured={workosConfigured}
					initialAuth={initialAuth}
				>
					<ThemeProvider>
						<TooltipProvider>
							<Toaster position="bottom-right" />
							{children}
						</TooltipProvider>
					</ThemeProvider>
				</ConvexClientProvider>
			</body>
		</html>
	);
}
