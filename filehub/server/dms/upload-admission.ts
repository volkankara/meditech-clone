import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";

type Release = () => void;
type Waiter = { grant: () => void; fail: (error: AppError) => void };
const busy = () => new AppError(429, "DMS_UPLOAD_BUSY", "Belge yükleme kapasitesi dolu. Biraz sonra yeniden deneyin.");
const aborted = () => new AppError(499, "DMS_UPLOAD_ABORTED", "Belge yüklemesi iptal edildi.");

/** One API process shares this FIFO across create/version uploads. Admission precedes multipart buffering. */
export class UploadAdmission {
  private active = 0;
  private pending: Waiter[] = [];
  private closed = false;

  constructor(private readonly capacity: number, private readonly pendingLimit: number, private readonly waitMs: number) {}

  acquire(signal: AbortSignal): Promise<Release> {
    if (this.closed) return Promise.reject(this.closingError());
    if (signal.aborted) return Promise.reject(aborted());
    if (this.active < this.capacity) return Promise.resolve(this.lease());
    if (this.pending.length >= this.pendingLimit) return Promise.reject(busy());
    return new Promise((resolve, reject) => {
      const remove = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        const index = this.pending.indexOf(waiter);
        if (index !== -1) this.pending.splice(index, 1);
      };
      const waiter: Waiter = {
        grant: () => { remove(); resolve(this.lease()); },
        fail: (error) => { remove(); reject(error); },
      };
      const cancel = () => waiter.fail(aborted());
      const timer = setTimeout(() => waiter.fail(busy()), this.waitMs);
      signal.addEventListener("abort", cancel, { once: true });
      this.pending.push(waiter);
    });
  }

  close() {
    this.closed = true;
    for (const waiter of [...this.pending]) waiter.fail(this.closingError());
  }

  private closingError() { return new AppError(503, "DMS_UPLOAD_CLOSING", "Sunucu kapanıyor; yüklemeyi yeniden deneyin."); }

  private lease(): Release {
    this.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      if (!this.closed) this.pending[0]?.grant();
    };
  }
}

type UploadState = { processing: boolean; release: Release; request: FastifyRequest; stopReceiveTimer: () => void };

const admissions = new WeakMap<FastifyInstance, ReturnType<typeof createDocumentUploadAdmission>>();

/** Uploads, inspections and generated files share the same per-process memory budget. */
export function documentUploadAdmission(app: FastifyInstance, config: AppConfig) {
  let admission = admissions.get(app);
  if (!admission) {
    admission = createDocumentUploadAdmission(app, config);
    admissions.set(app, admission);
  }
  return admission;
}

function createDocumentUploadAdmission(app: FastifyInstance, config: AppConfig) {
  const gate = new UploadAdmission(config.DMS_MAX_CONCURRENT_UPLOADS, config.DMS_MAX_PENDING_UPLOADS, config.DMS_UPLOAD_QUEUE_TIMEOUT_MS);
  const states = new WeakMap<FastifyRequest, UploadState>();
  const receiving = new Set<UploadState>();
  app.addHook("preClose", async () => {
    gate.close();
    for (const state of [...receiving]) state.request.raw.destroy();
  });
  const release = (request: FastifyRequest) => states.get(request)?.release();
  return {
    onRequest: async (request: FastifyRequest, reply: FastifyReply) => {
      const controller = new AbortController();
      let state: UploadState | undefined = undefined;
      const cancel = () => {
        controller.abort();
        // A disconnected client must NOT release capacity while a storage/DB operation still runs.
        if (!state?.processing) state?.release();
      };
      request.raw.once("aborted", cancel);
      reply.raw.once("close", cancel);
      if (request.raw.aborted || reply.raw.destroyed) cancel();
      let permit: Release;
      try { permit = await gate.acquire(controller.signal); }
      catch (error) {
        request.raw.removeListener("aborted", cancel);
        reply.raw.removeListener("close", cancel);
        if (error instanceof AppError && error.statusCode === 429) reply.header("retry-after", "1");
        throw error;
      }
      let released = false;
      const timer = setTimeout(() => request.raw.destroy(new AppError(408, "DMS_UPLOAD_TIMEOUT", "Belge yükleme süresi aşıldı.")), config.DMS_UPLOAD_RECEIVE_TIMEOUT_MS);
      timer.unref();
      state = { request, processing: false, stopReceiveTimer: () => clearTimeout(timer), release: () => {
        if (released) return;
        released = true;
        clearTimeout(timer);
        receiving.delete(state!);
        states.delete(request);
        request.raw.removeListener("aborted", cancel);
        reply.raw.removeListener("close", cancel);
        request.body = undefined;
        permit();
      } };
      states.set(request, state);
      receiving.add(state);
      if (controller.signal.aborted) { state.release(); throw aborted(); }
    },
    onError: async (request: FastifyRequest, reply: FastifyReply) => {
      // Do not retain an unfinished HTTP/1 body after early auth/admission rejection.
      if (!request.raw.complete) reply.header("connection", "close");
      release(request);
    },
    onSend: async (request: FastifyRequest, _reply: FastifyReply, payload: unknown) => {
      // Covers a pre-handler that sends an early reply, in addition to ordinary validation/parser errors.
      if (!states.get(request)?.processing) release(request);
      return payload;
    },
    run: <T>(handler: (request: FastifyRequest, reply: FastifyReply) => Promise<T>) => async (request: FastifyRequest, reply: FastifyReply): Promise<T> => {
      const state = states.get(request);
      if (!state) throw aborted();
      state.processing = true;
      // This deadline bounds slow body reception, not storage commits.
      state.stopReceiveTimer();
      receiving.delete(state);
      try { return await handler(request, reply); }
      finally { state.release(); }
    },
  };
}
