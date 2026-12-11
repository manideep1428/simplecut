import { describe, expect, test } from "bun:test";
import {
	extractWorkOSError,
	isDuplicateUserError,
	isInvalidCredentialsError,
	resolveAuthFeedbackFromResponse,
} from "../workos-auth-errors";

describe("WorkOS Auth Error & OTP Toast Tone Classifier", () => {
	test("extracts nested WorkOS error codes, messages, and pending tokens", () => {
		const err = {
			status: 403,
			rawData: {
				code: "email_verification_required",
				message: "Email verification required.",
				pending_authentication_token: "pat_123",
			},
		};
		expect(extractWorkOSError(err)).toEqual({
			code: "email_verification_required",
			message: "Email verification required.",
			pendingAuthenticationToken: "pat_123",
			status: 403,
		});
	});

	test("detects invalid credentials vs duplicate user cleanly", () => {
		expect(
			isInvalidCredentialsError({
				code: "invalid_credentials",
				message: "Invalid credentials for 'user@example.com'.",
			}),
		).toBe(true);
		expect(
			isInvalidCredentialsError({
				message: "Invalid credentials for 'saimanideep.ch12345@gmail.com'.",
			}),
		).toBe(true);
		expect(
			isDuplicateUserError({
				code: "email_not_available",
				message: "Email already exists.",
			}),
		).toBe(true);
	});

	test("maps OTP challenges to info tone (never red error) and user_not_found to warning", () => {
		const otpFeedback = resolveAuthFeedbackFromResponse({
			ok: false,
			requiresVerification: true,
			message: "We sent a 6-digit code.",
		});
		expect(otpFeedback.tone).toBe("info");
		expect(otpFeedback.message).toBe("We sent a 6-digit code.");

		const resentFeedback = resolveAuthFeedbackFromResponse({
			ok: true,
			resent: true,
			message: "Code resent.",
		});
		expect(resentFeedback.tone).toBe("info");

		const notFoundFeedback = resolveAuthFeedbackFromResponse({
			ok: false,
			code: "user_not_found",
			error: "Account not found for 'test@example.com'.",
		});
		expect(notFoundFeedback.tone).toBe("warning");
		expect(notFoundFeedback.code).toBe("user_not_found");

		const wrongPasswordFeedback = resolveAuthFeedbackFromResponse({
			ok: false,
			code: "invalid_credentials",
			error: "Incorrect password.",
		});
		expect(wrongPasswordFeedback.tone).toBe("error");
	});
});
