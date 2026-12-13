import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.interval("recover interrupted edits", { minutes: 1 }, internal.editJobs.expireInterrupted, {});
export default crons;
