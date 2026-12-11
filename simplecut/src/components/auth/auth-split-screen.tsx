"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { toast } from "sonner";
import {
	ArrowRight,
	CheckCircle2,
	ChevronLeft,
	ChevronRight,
	Eye,
	EyeOff,
	Film,
	Info,
	MailCheck,
	Mic,
	Plus,
	Sparkles,
	Type,
	Volume2,
	Wand2,
	X,
} from "lucide-react";
import { SimpleCutLogo } from "@/components/simple-cut-logo";
import {
	resolveAuthFeedbackFromResponse,
	type AuthFeedback,
} from "@/lib/workos-auth-errors";
import { cn } from "@/utils/ui";

interface AuthSplitScreenProps {
	initialMode?: "sign-in" | "sign-up";
	workosConfigured: boolean;
}

export function AuthSplitScreen({
	initialMode = "sign-up",
	workosConfigured,
}: AuthSplitScreenProps) {
	const router = useRouter();
	const searchParams = useSearchParams();
	const { user, loading: authLoading } = useAuth();
	const returnTo = searchParams.get("returnTo") || "/projects";
	const urlError = searchParams.get("error");

	useEffect(() => {
		if (!authLoading && user) {
			router.replace(returnTo.startsWith("/") ? returnTo : "/projects");
		}
	}, [authLoading, user, returnTo, router]);

	const [mode, setMode] = useState<"sign-in" | "sign-up">(initialMode);
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [verificationCode, setVerificationCode] = useState("");
	const [pendingToken, setPendingToken] = useState<string | null>(null);
	const [showPassword, setShowPassword] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [isResendingOtp, setIsResendingOtp] = useState(false);
	const [authFeedback, setAuthFeedback] = useState<AuthFeedback | null>(() => {
		if (urlError === "workos_not_configured") {
			return {
				tone: "warning",
				code: "workos_not_configured",
				message:
					"WorkOS AuthKit keys are not configured yet. Add WORKOS_CLIENT_ID, WORKOS_API_KEY, and WORKOS_COOKIE_PASSWORD first.",
			};
		}
		return null;
	});

	const isSignUp = mode === "sign-up";
	const googleHref = `/api/auth/google?returnTo=${encodeURIComponent(returnTo)}`;
	const hostedHref = `/api/auth/hosted?screenHint=${mode}&returnTo=${encodeURIComponent(returnTo)}`;

	if (!authLoading && user) {
		return (
			<div className="min-h-screen w-full bg-white text-zinc-950 flex flex-col items-center justify-center gap-3 px-6">
				<SimpleCutLogo className="size-7" />
				<p className="text-sm text-zinc-600">Opening your Dashboard...</p>
			</div>
		);
	}

	function showFeedbackToast(feedback: AuthFeedback) {
		if (feedback.tone === "success") {
			toast.success(feedback.message);
		} else if (feedback.tone === "info") {
			toast.info(feedback.message);
		} else if (feedback.tone === "warning") {
			toast.warning(feedback.message);
		} else {
			toast.error(feedback.message);
		}
	}

	async function handleResendOtp() {
		if (!email.trim() || isResendingOtp) return;
		setIsResendingOtp(true);
		try {
			const response = await fetch("/api/auth/password", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					action: "resend-code",
					email: email.trim(),
				}),
			});
			const data = (await response.json()) as {
				ok?: boolean;
				resent?: boolean;
				code?: string;
				message?: string;
				error?: string;
			};
			const feedback = resolveAuthFeedbackFromResponse(data);
			setAuthFeedback(feedback);
			showFeedbackToast(feedback);
		} catch (error) {
			const feedback: AuthFeedback = {
				tone: "error",
				message:
					error instanceof Error ? error.message : "Failed to resend OTP.",
			};
			setAuthFeedback(feedback);
			showFeedbackToast(feedback);
		} finally {
			setIsResendingOtp(false);
		}
	}

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		if (isSubmitting) return;
		setAuthFeedback(null);
		setIsSubmitting(true);

		try {
			const payload = pendingToken
				? {
						action: "verify-email" as const,
						code: verificationCode.trim(),
						pendingAuthenticationToken: pendingToken,
						returnTo,
					}
				: {
						action: mode,
						email: email.trim(),
						password,
						returnTo,
					};

			const response = await fetch("/api/auth/password", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			});
			const data = (await response.json()) as {
				ok?: boolean;
				code?: string;
				requiresVerification?: boolean;
				pendingAuthenticationToken?: string;
				returnTo?: string;
				message?: string;
				error?: string;
			};

			if (data.requiresVerification && data.pendingAuthenticationToken) {
				setPendingToken(data.pendingAuthenticationToken);
				const feedback = resolveAuthFeedbackFromResponse(data);
				setAuthFeedback(feedback);
				showFeedbackToast(feedback);
				return;
			}

			if (!response.ok || !data.ok) {
				const feedback = resolveAuthFeedbackFromResponse(data);
				setAuthFeedback(feedback);
				showFeedbackToast(feedback);
				return;
			}

			const successFeedback = resolveAuthFeedbackFromResponse(data);
			setAuthFeedback(successFeedback);
			showFeedbackToast(successFeedback);
			router.push(data.returnTo || "/projects");
			router.refresh();
		} catch (error) {
			const feedback: AuthFeedback = {
				tone: "error",
				message:
					error instanceof Error ? error.message : "Network error during sign in.",
			};
			setAuthFeedback(feedback);
			showFeedbackToast(feedback);
		} finally {
			setIsSubmitting(false);
		}
	}

	return (
		<div className="min-h-screen w-full bg-white text-zinc-950 grid grid-cols-1 lg:grid-cols-2">
			{/* Left Auth Column */}
			<div className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-16">
				<div className="mx-auto w-full max-w-[390px]">
					<Link
						href="/"
						className="mb-10 inline-flex items-center gap-2 text-zinc-950"
					>
						<SimpleCutLogo className="size-6" />
						<span className="font-heading text-base font-semibold tracking-tight">
							SimpleCut
						</span>
					</Link>

					<h1 className="font-heading text-[2rem] font-semibold tracking-tight text-zinc-950">
						Your edits live here.
					</h1>

					{!workosConfigured && (
						<div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900">
							WorkOS AuthKit is ready in code — set{" "}
							<code className="font-mono font-medium">WORKOS_CLIENT_ID</code>,{" "}
							<code className="font-mono font-medium">WORKOS_API_KEY</code>, and{" "}
							<code className="font-mono font-medium">
								WORKOS_COOKIE_PASSWORD
							</code>{" "}
							(or run{" "}
							<code className="font-mono font-medium">
								npx convex integration workos provision-team
							</code>
							) to enable live sign-in.
						</div>
					)}

					<div className="mt-7">
						<a
							href={googleHref}
							data-testid="google-auth-button"
							className={cn(
								"flex h-11 w-full items-center justify-center gap-2.5 rounded-full border border-violet-300/90 bg-white px-4 text-sm font-medium text-zinc-900 shadow-[0_0_0_1px_rgba(139,92,246,0.12)] transition-all hover:border-violet-400 hover:bg-zinc-50",
							)}
						>
							<GoogleLogo />
							<span>Continue with Google</span>
						</a>
					</div>

					<div className="my-5 flex items-center gap-3">
						<div className="h-px flex-1 bg-zinc-200" />
						<span className="text-xs font-medium text-zinc-400">or</span>
						<div className="h-px flex-1 bg-zinc-200" />
					</div>

					<form onSubmit={handleSubmit} className="space-y-4">
						{!pendingToken ? (
							<>
								<div>
									<label
										htmlFor="auth-email"
										className="mb-1.5 block text-xs font-medium text-zinc-700"
									>
										Email
									</label>
									<input
										id="auth-email"
										name="email"
										type="email"
										autoComplete="email"
										required
										placeholder="Email"
										value={email}
										onChange={(e) => setEmail(e.target.value)}
										className="h-11 w-full rounded-xl border border-zinc-200/80 bg-zinc-100/90 px-3.5 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition focus:border-zinc-400 focus:bg-white"
									/>
								</div>

								<div>
									<label
										htmlFor="auth-password"
										className="mb-1.5 block text-xs font-medium text-zinc-700"
									>
										Password
									</label>
									<div className="relative">
										<input
											id="auth-password"
											name="password"
											type={showPassword ? "text" : "password"}
											autoComplete={
												isSignUp ? "new-password" : "current-password"
											}
											required
											minLength={isSignUp ? 8 : 1}
											placeholder={
												isSignUp ? "Create a password" : "Enter your password"
											}
											value={password}
											onChange={(e) => setPassword(e.target.value)}
											className="h-11 w-full rounded-xl border border-zinc-200/80 bg-zinc-100/90 px-3.5 pr-11 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition focus:border-zinc-400 focus:bg-white"
										/>
										<button
											type="button"
											onClick={() => setShowPassword((prev) => !prev)}
											aria-label={
												showPassword ? "Hide password" : "Show password"
											}
											className="absolute inset-y-0 right-0 flex items-center px-3.5 text-zinc-400 hover:text-zinc-600 cursor-pointer"
										>
											{showPassword ? (
												<EyeOff className="size-4" />
											) : (
												<Eye className="size-4" />
											)}
										</button>
									</div>
								</div>
							</>
						) : (
							<div className="space-y-2">
								<div className="flex items-center justify-between">
									<label
										htmlFor="auth-code"
										className="block text-xs font-medium text-zinc-700"
									>
										Email verification OTP
									</label>
									<button
										type="button"
										onClick={() => {
											setPendingToken(null);
											setVerificationCode("");
											setAuthFeedback(null);
										}}
										className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
									>
										Back
									</button>
								</div>
								<input
									id="auth-code"
									name="code"
									type="text"
									inputMode="numeric"
									required
									autoFocus
									placeholder="Enter 6-digit code"
									value={verificationCode}
									onChange={(e) => setVerificationCode(e.target.value)}
									className="h-11 w-full rounded-xl border border-sky-200 bg-sky-50/40 px-3.5 text-sm tracking-widest text-zinc-900 placeholder:text-zinc-400 outline-none transition focus:border-sky-400 focus:bg-white"
								/>
								<div className="flex items-center justify-between text-[11px] text-zinc-500">
									<span>Sent to {email}</span>
									<button
										type="button"
										disabled={isResendingOtp}
										onClick={() => void handleResendOtp()}
										className="font-semibold text-sky-700 hover:underline disabled:opacity-60 cursor-pointer"
									>
										{isResendingOtp ? "Sending..." : "Resend code"}
									</button>
								</div>
							</div>
						)}

						{authFeedback && (
							<div
								role={authFeedback.tone === "error" ? "alert" : "status"}
								data-testid={`auth-feedback-${authFeedback.tone}`}
								className={cn(
									"flex flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed",
									authFeedback.tone === "info" &&
										"border-sky-200 bg-sky-50 text-sky-900",
									authFeedback.tone === "success" &&
										"border-emerald-200 bg-emerald-50 text-emerald-900",
									authFeedback.tone === "warning" &&
										"border-amber-200 bg-amber-50 text-amber-900",
									authFeedback.tone === "error" &&
										"border-red-200 bg-red-50 text-red-700",
								)}
							>
								<div className="flex items-start gap-2">
									{authFeedback.tone === "info" && (
										<MailCheck className="mt-0.5 size-4 shrink-0 text-sky-600" />
									)}
									{authFeedback.tone === "success" && (
										<CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
									)}
									{authFeedback.tone === "warning" && (
										<Info className="mt-0.5 size-4 shrink-0 text-amber-600" />
									)}
									<span>{authFeedback.message}</span>
								</div>

								{authFeedback.code === "user_not_found" && (
									<button
										type="button"
										onClick={() => {
											setMode("sign-up");
											setPendingToken(null);
											setAuthFeedback({
												tone: "info",
												message: `Create a new account for '${email}'.`,
											});
										}}
										className="self-start font-semibold text-amber-950 underline underline-offset-2 hover:opacity-80 cursor-pointer"
									>
										Create account with this email &rarr;
									</button>
								)}

								{authFeedback.code === "user_already_exists" && (
									<button
										type="button"
										onClick={() => {
											setMode("sign-in");
											setPendingToken(null);
											setAuthFeedback({
												tone: "info",
												message: `Sign in to your existing account for '${email}'.`,
											});
										}}
										className="self-start font-semibold text-amber-950 underline underline-offset-2 hover:opacity-80 cursor-pointer"
									>
										Sign in instead &rarr;
									</button>
								)}
							</div>
						)}

						<button
							type="submit"
							disabled={isSubmitting}
							data-testid="email-auth-submit"
							className="mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-zinc-900 px-5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:opacity-60 cursor-pointer"
						>
							<span>
								{pendingToken
									? isSubmitting
										? "Verifying..."
										: "Verify email"
									: isSignUp
										? isSubmitting
											? "Creating account..."
											: "Create account"
										: isSubmitting
											? "Signing in..."
											: "Sign in"}
							</span>
							<ArrowRight className="size-4" />
						</button>
					</form>

					<div className="mt-5 text-center text-xs text-zinc-500">
						{isSignUp ? (
							<>
								Already have an account?{" "}
								<button
									type="button"
									onClick={() => {
										setMode("sign-in");
										setPendingToken(null);
										setAuthFeedback(null);
									}}
									className="font-semibold text-zinc-900 hover:underline cursor-pointer"
								>
									Sign in
								</button>
							</>
						) : (
							<>
								Don&apos;t have an account?{" "}
								<button
									type="button"
									onClick={() => {
										setMode("sign-up");
										setPendingToken(null);
										setAuthFeedback(null);
									}}
									className="font-semibold text-zinc-900 hover:underline cursor-pointer"
								>
									Create account
								</button>
							</>
						)}
					</div>

					<p className="mt-3 text-center text-[11px] text-zinc-400">
						By continuing, you agree to our{" "}
						<Link
							href="/projects"
							className="underline underline-offset-2 hover:text-zinc-600"
						>
							Privacy Policy
						</Link>
						.{" "}
						<a
							href={hostedHref}
							className="ml-1 underline underline-offset-2 hover:text-zinc-600"
						>
							SSO / WorkOS Hosted
						</a>
					</p>
				</div>
			</div>

			{/* Right Visual Showcase Carousel Panel */}
			<AuthShowcaseCarousel />
		</div>
	);
}

const AUTH_SHOWCASE_SLIDE_COUNT = 3;
const AUTO_SCROLL_INTERVAL_MS = 3800;

const SLIDE_BACKGROUNDS = [
	"from-[#1b2733] via-[#2b3f52] to-[#1f2920]",
	"from-[#1b2b20] via-[#2b4231] to-[#1a221d]",
	"from-[#221a2d] via-[#34263f] to-[#1b1c28]",
] as const;

function AuthShowcaseCarousel() {
	const [activeIndex, setActiveIndex] = useState(0);
	const [isPaused, setIsPaused] = useState(false);
	const [captionStyle, setCaptionStyle] = useState<"lime" | "amber" | "white">("lime");
	const [overlayHeadline, setOverlayHeadline] = useState("GOLDEN HOUR CUTS");
	const [imageLook, setImageLook] = useState<"cinematic" | "warm" | "crisp">("cinematic");

	useEffect(() => {
		if (isPaused) return;
		const timer = setInterval(() => {
			setActiveIndex((prev) => (prev + 1) % AUTH_SHOWCASE_SLIDE_COUNT);
		}, AUTO_SCROLL_INTERVAL_MS);
		return () => clearInterval(timer);
	}, [isPaused]);

	const goPrev = () => {
		setActiveIndex(
			(prev) =>
				(prev - 1 + AUTH_SHOWCASE_SLIDE_COUNT) % AUTH_SHOWCASE_SLIDE_COUNT,
		);
	};

	const goNext = () => {
		setActiveIndex((prev) => (prev + 1) % AUTH_SHOWCASE_SLIDE_COUNT);
	};

	return (
		<div className="hidden lg:block p-4 pl-0">
			<div
				onMouseEnter={() => setIsPaused(true)}
				onMouseLeave={() => setIsPaused(false)}
				data-testid="auth-showcase-carousel"
				className={cn(
					"relative flex h-full min-h-[640px] w-full flex-col items-center justify-center overflow-hidden rounded-[26px] bg-gradient-to-br p-8 transition-all duration-700",
					SLIDE_BACKGROUNDS[activeIndex],
				)}
			>
				{/* Subtle Ambient Photo Backdrop Matching Active Slide */}
				<img
					src={
						activeIndex === 0
							? "/home/feature-studio.jpg"
							: activeIndex === 1
								? "/home/feature-pick.jpg"
								: "/home/usecase-social.jpg"
					}
					alt=""
					aria-hidden="true"
					className="pointer-events-none absolute inset-0 size-full object-cover opacity-35 blur-md scale-105 transition-all duration-700"
				/>
				<div
					aria-hidden="true"
					className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/35 to-black/30"
				/>

				{/* Top Auto-Scroll Status Strip */}
				<div className="relative z-10 mb-5 flex w-full max-w-[500px] items-center justify-between px-2">
					<span className="inline-flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1 text-[11px] font-medium text-white/90 backdrop-blur-md">
						<span
							className={cn(
								"size-1.5 rounded-full",
								isPaused ? "bg-amber-400" : "bg-[#9ae600] animate-pulse",
							)}
						/>
						<span>
							{activeIndex === 0
								? "AI Studio & Insights"
								: activeIndex === 1
									? "AI Image Edit"
									: "AI Text & Caption Edit"}
						</span>
					</span>
					<span className="rounded-full bg-black/45 px-2.5 py-1 font-mono text-[10px] text-white/75 backdrop-blur-md">
						{isPaused ? "Paused on hover" : "Auto-scrolling"}
					</span>
				</div>

				{/* Smooth Auto-Scrolling Viewport */}
				<div className="relative z-10 w-full max-w-[500px] overflow-hidden">
					<div
						className="flex transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
						style={{ transform: `translateX(-${activeIndex * 100}%)` }}
					>
						{/* Slide 1: Real Studio Footage + Insights */}
						<div className="w-full shrink-0 flex items-center justify-center gap-4 px-2">
							<div className="relative h-60 w-36 overflow-hidden rounded-2xl border border-white/20 bg-zinc-900 shadow-2xl">
								<img
									src="/home/feature-studio.jpg"
									alt="Podcast studio clip"
									className="size-full object-cover"
								/>
								<div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent" />
								<span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-zinc-950/80 px-2.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
									<span className="size-1.5 rounded-full bg-[#9ae600]" />
									Video active
								</span>
							</div>

							<div className="w-[306px] overflow-hidden rounded-2xl border border-white/15 bg-white shadow-2xl">
								<div className="relative h-36 bg-zinc-900">
									<img
										src="/home/feature-studio.jpg"
										alt="Studio take preview"
										className="size-full object-cover object-center"
									/>
									<div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
									<div className="absolute inset-x-3 bottom-3 flex flex-col gap-1.5">
										<div className="text-[10px] font-mono font-medium text-white">
											0:14 / 0:37
										</div>
										<div className="h-1 w-full overflow-hidden rounded-full bg-white/35">
											<div className="h-full w-[38%] rounded-full bg-[#9ae600]" />
										</div>
									</div>
								</div>

								<div className="p-4 text-zinc-900">
									<div className="flex items-center justify-between">
										<span className="text-sm font-semibold">Insights</span>
										<X className="size-3.5 text-zinc-400" />
									</div>

									<ul className="mt-3 space-y-2 text-[11px] text-zinc-600">
										<li className="flex items-start gap-2">
											<Sparkles className="mt-0.5 size-3.5 shrink-0 text-zinc-500" />
											<span>Warm studio take synced with crystal voice.</span>
										</li>
										<li className="flex items-center gap-2">
											<Mic className="size-3.5 shrink-0 text-zinc-500" />
											<span>direct address</span>
										</li>
										<li className="flex items-center gap-2">
											<Volume2 className="size-3.5 shrink-0 text-zinc-500" />
											<span>16 kHz isolated voice</span>
										</li>
										<li className="flex items-center gap-2">
											<Film className="size-3.5 shrink-0 text-zinc-500" />
											<span>4K proxy + cloud timeline</span>
										</li>
									</ul>

									<p className="mt-3 text-[10px] text-zinc-400">
										studio-take.mp4 · 1920×1080 · Bunny CDN
									</p>

									<div className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-zinc-950 text-xs font-medium text-white">
										<Plus className="size-3.5" />
										<span>Add to Timeline</span>
									</div>
								</div>
							</div>
						</div>

						{/* Slide 2: Interactive Image Edit */}
						<div className="w-full shrink-0 flex items-center justify-center px-2">
							<div className="w-[410px] overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/92 text-zinc-100 shadow-2xl backdrop-blur-md">
								<div className="relative h-56 overflow-hidden">
									<img
										src="/home/feature-pick.jpg"
										alt="Forest archway image edit preview"
										className={cn(
											"size-full object-cover transition-all duration-500",
											imageLook === "warm" && "sepia-[0.28] saturate-150 brightness-105",
											imageLook === "crisp" && "contrast-125 saturate-115",
										)}
									/>
									{/* Selection Region Box matching canvas pick */}
									<div className="absolute inset-x-16 top-7 bottom-7 rounded-xl border-2 border-dashed border-[#9ae600] bg-[#9ae600]/10">
										<span className="absolute -top-2.5 left-2 rounded-full bg-[#9ae600] px-2 py-0.5 text-[10px] font-semibold text-black">
											Image Edit · Target Archway
										</span>
									</div>
									<div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-2">
										<span className="rounded-full bg-black/75 px-2.5 py-1 text-[10px] font-medium text-white backdrop-blur-sm">
											Look: {imageLook}
										</span>
										<div className="flex items-center gap-1 rounded-full bg-black/75 p-1 backdrop-blur-sm">
											{(["cinematic", "warm", "crisp"] as const).map((look) => (
												<button
													key={look}
													type="button"
													onClick={() => setImageLook(look)}
													className={cn(
														"rounded-full px-2 py-0.5 text-[10px] font-medium capitalize transition cursor-pointer",
														imageLook === look
															? "bg-[#9ae600] text-black"
															: "text-zinc-300 hover:text-white",
													)}
												>
													{look}
												</button>
											))}
										</div>
									</div>
								</div>

								<div className="p-4">
									<div className="flex items-center justify-between text-xs font-semibold">
										<span className="inline-flex items-center gap-1.5">
											<Wand2 className="size-3.5 text-[#9ae600]" />
											Canvas Image Edit
										</span>
										<span className="font-mono text-[10px] text-zinc-400">
											Gemini Image Edit
										</span>
									</div>
									<div className="mt-2.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-300">
										&ldquo;Enhance golden sunbeams through the moss archway and keep foreground foliage crisp.&rdquo;
									</div>
									<div className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-[#9ae600] text-xs font-semibold text-black">
										<Sparkles className="size-3.5" />
										<span>Apply Image Edit</span>
									</div>
								</div>
							</div>
						</div>

						{/* Slide 3: Live Text Edit & Multi-Track Captions */}
						<div className="w-full shrink-0 flex items-center justify-center px-2">
							<div className="w-[410px] overflow-hidden rounded-2xl border border-white/15 bg-white text-zinc-900 shadow-2xl">
								<div className="relative h-48 bg-zinc-950 overflow-hidden">
									<img
										src="/home/usecase-product.jpg"
										alt="Text edit overlay reel"
										className="size-full object-cover"
									/>
									<div className="absolute inset-0 bg-black/30" />
									{/* Editable Kinetic Text Layer */}
									<div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
										<span className="mb-2 rounded-full bg-black/70 px-2.5 py-0.5 font-mono text-[10px] text-zinc-200 backdrop-blur-sm">
											Editable Text Overlay
										</span>
										<p
											className={cn(
												"font-heading text-2xl font-bold tracking-tight drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)] transition-colors",
												captionStyle === "lime" && "text-[#b8f338]",
												captionStyle === "amber" && "text-amber-300",
												captionStyle === "white" && "text-white",
											)}
										>
											{overlayHeadline || "GOLDEN HOUR CUTS"}
										</p>
									</div>
								</div>

								<div className="p-4">
									<div className="flex items-center justify-between text-xs font-semibold text-zinc-900">
										<span className="inline-flex items-center gap-1.5">
											<Type className="size-3.5 text-zinc-700" />
											Text &amp; Caption Editor
										</span>
										<div className="flex items-center gap-1">
											{(["lime", "amber", "white"] as const).map((color) => (
												<button
													key={color}
													type="button"
													onClick={() => setCaptionStyle(color)}
													aria-label={`Set text color ${color}`}
													className={cn(
														"size-4 rounded-full border cursor-pointer transition-transform",
														color === "lime" && "bg-[#9ae600]",
														color === "amber" && "bg-amber-400",
														color === "white" && "bg-zinc-200",
														captionStyle === color
															? "scale-110 ring-2 ring-zinc-900 ring-offset-1"
															: "opacity-75 hover:opacity-100",
													)}
												/>
											))}
										</div>
									</div>

									<input
										type="text"
										value={overlayHeadline}
										onChange={(e) => setOverlayHeadline(e.target.value)}
										onFocus={() => setIsPaused(true)}
										placeholder="Edit live headline text..."
										aria-label="Edit showcase overlay text"
										className="mt-2.5 h-9 w-full rounded-xl border border-zinc-200 bg-zinc-100 px-3 text-xs font-medium text-zinc-900 outline-none focus:border-zinc-400 focus:bg-white"
									/>

									<div className="mt-3 grid grid-cols-3 gap-1.5 font-mono text-[10px]">
										<div className="rounded-lg bg-zinc-100 px-2.5 py-1.5 text-zinc-700">
											Track: Text 01
										</div>
										<div className="rounded-lg bg-zinc-100 px-2.5 py-1.5 text-zinc-700">
											00:02 - 00:08
										</div>
										<div className="rounded-lg bg-zinc-900 px-2.5 py-1.5 text-center text-white">
											Bunny Synced
										</div>
									</div>
								</div>
							</div>
						</div>
					</div>
				</div>

				{/* Carousel Controls + Animated Auto-Scroll Indicators */}
				<div className="relative z-20 mt-6 flex w-full max-w-[500px] items-center justify-between px-2">
					<div className="flex items-center gap-1.5">
						<button
							type="button"
							onClick={goPrev}
							data-testid="auth-carousel-prev"
							aria-label="Previous showcase slide"
							className="flex size-8 items-center justify-center rounded-full bg-zinc-950/55 text-white backdrop-blur-sm transition hover:bg-zinc-950/80 cursor-pointer"
						>
							<ChevronLeft className="size-4" />
						</button>
						<button
							type="button"
							onClick={goNext}
							data-testid="auth-carousel-next"
							aria-label="Next showcase slide"
							className="flex size-8 items-center justify-center rounded-full bg-zinc-950/55 text-white backdrop-blur-sm transition hover:bg-zinc-950/80 cursor-pointer"
						>
							<ChevronRight className="size-4" />
						</button>
					</div>

					<div
						role="tablist"
						aria-label="Feature highlights"
						className="flex items-center gap-1.5"
					>
						{[0, 1, 2].map((index) => {
							const active = index === activeIndex;
							return (
								<button
									key={index}
									type="button"
									role="tab"
									aria-selected={active}
									aria-label={`Slide ${index + 1}`}
									data-testid={`auth-carousel-dot-${index}`}
									onClick={() => setActiveIndex(index)}
									className={cn(
										"relative h-1.5 overflow-hidden rounded-full transition-all cursor-pointer",
										active ? "w-8 bg-white/35" : "w-2 bg-white/45 hover:bg-white/75",
									)}
								>
									{active && (
										<span
											key={`${activeIndex}-${isPaused}`}
											className="block h-full w-full rounded-full bg-white"
										/>
									)}
								</button>
							);
						})}
					</div>
				</div>
			</div>
		</div>
	);
}

function GoogleLogo() {
	return (
		<svg className="size-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
			<path
				fill="#4285F4"
				d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
			/>
			<path
				fill="#34A853"
				d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
			/>
			<path
				fill="#FBBC05"
				d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
			/>
			<path
				fill="#EA4335"
				d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
			/>
		</svg>
	);
}
