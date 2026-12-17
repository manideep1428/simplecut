import { expect, it, mock } from "bun:test"
import { api, internal } from "@convex/_generated/api"
import type { MutationCtx } from "@convex/_generated/server"
import { listMediaRecords, upsertMediaRecord } from "@convex/backend"
import { beginWorkflow, expireInterrupted, startEditJob, updateEditJob } from "@convex/editJobs"
import { handlerFor } from "../../../test/convex-handler"

it("media operations use the session owner and preserve older project-owned records", async () => {
  const patch = mock()
  let identity: { subject: string } | null = { subject: "alice" }
  const rows = [
    { ownerId: "alice" },
    { ownerId: "bob" },
    { projectId: "project" },
  ]
  const ctx = {
    auth: { getUserIdentity: () => identity },
    db: {
      query: (table: string) => ({
        withIndex: () => ({
          unique: () => (table === "projects" ? { ownerId: "alice" } : rows[1]),
          order: () => ({ collect: () => rows }),
        }),
      }),
      patch,
    },
  } as unknown as MutationCtx
  const list = handlerFor(listMediaRecords, api.backend.listMediaRecords)
  const visible = await list(ctx, { projectId: "project", ownerId: "bob" })
  expect(visible.map((row) => row.ownerId)).toEqual(["alice", undefined])
  const write = handlerFor(upsertMediaRecord, api.backend.upsertMediaRecord)
  await expect(
    write(ctx, {
      ownerId: "bob",
      recordId: "existing",
      title: "Clip",
      mediaType: "video",
      createdAt: "today",
      updatedAt: "today",
    })
  ).rejects.toThrow("Record not found")
  expect(patch).not.toHaveBeenCalled()
  identity = null
  await expect(list(ctx, {})).rejects.toThrow("Authentication required")
})

it("expires abandoned jobs and rejects late updates to a recovered job", async () => {
  const now = Date.now()
  const rows = [
    {
      _id: "old",
      workerKey: "claim",
      status: "running",
      updatedAt: now - 180_000,
    },
    { _id: "live", workerKey: "other", status: "running", updatedAt: now },
  ]
  const ctx = {
    db: {
      query: () => ({
        withIndex: (_name: string, filter: (q: unknown) => void) => {
          let selected = [...rows]
          const q = {
            eq: (key: "status", value: string) => {
              selected = selected.filter((row) => row[key] === value)
              return q
            },
            lt: (key: "updatedAt", value: number) => {
              selected = selected.filter((row) => row[key] < value)
              return q
            },
          }
          filter(q)
          return {
            take: (n: number) => selected.slice(0, n),
            unique: () => rows[0],
          }
        },
      }),
      patch: (id: string, patch: object) =>
        Object.assign(
          rows.find((row) => row._id === id)!,
          patch
        ),
    },
  } as unknown as MutationCtx
  await handlerFor(expireInterrupted, internal.editJobs.expireInterrupted)(
    ctx,
    {}
  )
  expect(rows[0]).toMatchObject({ status: "failed", stage: "interrupted" })
  expect(rows[1]?.status).toBe("running")
  const ack = await handlerFor(updateEditJob, api.editJobs.updateEditJob)(ctx, {
    jobId: "old",
    workerKey: "claim",
    status: "completed",
  })
  expect(ack.stopped).toBe(true)
  expect(rows[0]?.status).toBe("failed")
})

it("retries dispatch only until the reserved workflow consumes its private input", async () => {
  const job = {
    _id: "row", jobId: "job", projectId: "project", ownerId: "owner",
    workerKey: "key", workflowInput: "edit input", status: "queued",
  }
  const ctx = {
    auth: { getUserIdentity: () => ({ subject: "owner" }) },
    db: {
      query: () => ({ withIndex: () => ({ unique: () => job }) }),
      patch: (_id: string, patch: object) => Object.assign(job, patch),
    },
  } as unknown as MutationCtx
  const claim = { jobId: job.jobId, workerKey: job.workerKey }
  const start = handlerFor(startEditJob, api.editJobs.startEditJob)
  const input = { ...claim, projectId: job.projectId, userMessageId: "u", modelMessageId: "m", prompt: "edit" }
  const retry = await start(ctx, input)
  expect(retry.dispatch).toBe(true)
  expect(retry.job).not.toHaveProperty("workerKey")
  expect(retry.job).not.toHaveProperty("workflowInput")
  const take = handlerFor(beginWorkflow, api.editJobs.beginWorkflow)
  await expect(take(ctx, { ...claim, workerKey: "other" })).rejects.toThrow("Invalid worker claim")
  expect(await take(ctx, claim)).toBe("edit input")
  // A retried workflow step re-enters the running job it started.
  expect(await take(ctx, claim)).toBe("edit input")
  expect((await start(ctx, input)).dispatch).toBe(false)
  const update = handlerFor(updateEditJob, api.editJobs.updateEditJob)
  await update(ctx, { ...claim, status: "failed" })
  expect(job).not.toHaveProperty("workflowInput", "edit input")
  expect(await take(ctx, claim)).toBeNull()
})
