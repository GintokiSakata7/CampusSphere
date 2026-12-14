import { app } from "./app.js";
import type { Bindings } from "./env.js";
import { handleWorkerQueueBatch, handleWorkerScheduledEvent, type JobQueueMessage } from "./modules/jobs/worker.js";

const handler: ExportedHandler<Bindings, JobQueueMessage> = {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(handleWorkerScheduledEvent(env));
  },
  async queue(batch, env) {
    await handleWorkerQueueBatch(batch, env);
  },
};

export default handler;
