import { expect, it, mock } from "bun:test";
import { api } from "@convex/_generated/api";
import type { MutationCtx } from "@convex/_generated/server";
import { listActiveOrRecent, listForProject, stopEditJob } from "@convex/editJobs";
import { getForProject, saveForProject } from "@convex/projectChats";
import {
	getLatestStyleJob,
	getOnboardingState,
	listMyStyleJobs,
	skipOnboarding,
} from "@convex/userSkills";
import { handlerFor } from "../../../test/convex-handler";

const project = { projectId: "shared-name" };

async function readSubscriptions(ctx: MutationCtx) {
	return {
		recent: await handlerFor(listActiveOrRecent, api.editJobs.listActiveOrRecent)(ctx, {}),
		jobs: await handlerFor(listForProject, api.editJobs.listForProject)(ctx, project),
		chat: await handlerFor(getForProject, api.projectChats.getForProject)(ctx, project),
		style: await handlerFor(getLatestStyleJob, api.userSkills.getLatestStyleJob)(ctx, {}),
		history: await handlerFor(listMyStyleJobs, api.userSkills.listMyStyleJobs)(ctx, {}),
		onboarding: await handlerFor(getOnboardingState, api.userSkills.getOnboardingState)(ctx, {}),
	};
}

it("returns no private data during an auth gap and scopes resumed subscriptions to the new owner", async () => {
	let identity: { subject: string } | null = null;
	const tables: Record<string, Record<string, unknown>[]> = {};
	for (const ownerId of ["alice", "bob"]) {
		const base = { ownerId, ...project, createdAt: 1 };
		(tables.editJobs ??= []).push(
			{ ...base, status: "running", workerKey: "secret", workflowInput: "private" },
			{ ...base, projectId: "other", status: "running" },
		);
		(tables.projectChats ??= []).push({ ...base, messagesJson: JSON.stringify([ownerId]) });
		(tables.styleJobs ??= []).push({ ...base, status: "running" });
		(tables.userSkills ??= []).push({ ...base, skillId: ownerId, isActive: true });
	}
	const query = mock((table: string) => ({
		withIndex(_index: string, filter: (q: { eq: (key: string, value: string) => unknown }) => void) {
			let rows = tables[table] ?? [];
			const range = {
				eq(key: string, value: string) {
					rows = rows.filter(row => row[key] === value);
					return range;
				},
			};
			filter(range);
			return {
				collect: () => rows,
				unique: () => rows[0] ?? null,
				order: () => ({ first: () => rows[0] ?? null }),
			};
		},
	}));
	const ctx = {
		auth: { getUserIdentity: async () => identity },
		db: { query },
	} as unknown as MutationCtx;
	for (const subject of ["alice", "bob"]) {
		query.mockClear();
		expect(await readSubscriptions(ctx)).toEqual({
			recent: [], jobs: [], chat: null, style: null, history: [], onboarding: null,
		});
		expect(query).not.toHaveBeenCalled();
		identity = { subject };
		const data = await readSubscriptions(ctx);
		expect(data.recent.map(job => job.ownerId)).toEqual([subject, subject]);
		expect(data.jobs.map(job => job.ownerId)).toEqual([subject]);
		expect(data.jobs[0]).not.toHaveProperty("workerKey");
		expect(data.jobs[0]).not.toHaveProperty("workflowInput");
		expect(data.chat?.messagesJson).toBe(JSON.stringify([subject]));
		expect(data.style?.ownerId).toBe(subject);
		expect(data.history.map(job => job.ownerId)).toEqual([subject]);
		expect(data.onboarding?.activeSkillId).toBe(subject);
		identity = null;
	}
	identity = { subject: "new-user" };
	expect((await readSubscriptions(ctx)).onboarding?.status).toBe("pending");
});

it("still rejects signed-out job, chat and onboarding writes before accessing storage", async () => {
	const query = mock();
	const ctx = {
		auth: { getUserIdentity: async () => null },
		db: { query },
	} as unknown as MutationCtx;
	await expect(handlerFor(stopEditJob, api.editJobs.stopEditJob)(ctx, {
		jobId: "job",
	})).rejects.toThrow("Authentication required");
	await expect(handlerFor(saveForProject, api.projectChats.saveForProject)(ctx, {
		...project, messagesJson: "[]",
	})).rejects.toThrow("Authentication required");
	await expect(handlerFor(skipOnboarding, api.userSkills.skipOnboarding)(ctx, {}))
		.rejects.toThrow("Authentication required");
	expect(query).not.toHaveBeenCalled();
});
