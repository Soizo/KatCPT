/** Client for the prompt worker. Scripts always run off the UI thread; a
 * script-less resolution stays on the caller's thread because it is just a
 * regex pass over a short prompt. */

import {
  buildVariables,
  isDefaultTemplate,
  resolvePrompt,
  type PromptContext,
  type PromptTemplate,
} from "./prompt-template";

export type PromptResolution = {
  script?: string;
  context: PromptContext;
  template: PromptTemplate;
  system: string;
  reminder?: string;
};

export type ResolvedPrompts = {
  system: string;
  reminder: string;
};

type Reply = {
  id: number;
  system?: string;
  reminder?: string;
  error?: string;
};

type Pending = {
  resolve: (value: ResolvedPrompts) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

let worker: Worker | undefined;
let nextId = 1;
const pending = new Map<number, Pending>();

const failAll = (message: string) => {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(new Error(message));
    pending.delete(id);
  }
  worker?.terminate();
  worker = undefined;
};

const ensureWorker = (): Worker => {
  if (worker) return worker;
  const created = new Worker(new URL("./prompt-worker.ts", import.meta.url), {
    type: "module",
  });
  created.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data;
    const entry = pending.get(reply.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(reply.id);
    if (reply.error) entry.reject(new Error(reply.error));
    else
      entry.resolve({
        system: reply.system ?? "",
        reminder: reply.reminder ?? "",
      });
  };
  created.onerror = (event) =>
    failAll(event.message || "The prompt script failed.");
  worker = created;
  return created;
};

const direct = async (request: PromptResolution): Promise<ResolvedPrompts> => {
  const vars: Record<string, string> = Object.assign(
    Object.create(null),
    buildVariables(request.context),
  );
  if (request.script) {
    const { runPromptScript } = await import("./prompt-script");
    Object.assign(vars, await runPromptScript(request.script, request.context));
  }
  return {
    system: resolvePrompt(request.system, vars, request.template).text,
    reminder: request.reminder
      ? resolvePrompt(request.reminder, vars, request.template, true).text
      : "",
  };
};

export const resolveAgentPrompts = (
  request: PromptResolution,
  timeoutMs = 1000,
): Promise<ResolvedPrompts> => {
  // Tests and plain default-brace runs do not need a worker; both paths use
  // the same resolver, so the prompt is byte-identical either way. A custom
  // regex goes through the worker so a pathological pattern cannot freeze the
  // UI thread.
  if (
    (!request.script && isDefaultTemplate(request.template)) ||
    typeof Worker === "undefined" ||
    import.meta.env.MODE === "test"
  )
    return direct(request);

  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      worker?.terminate();
      worker = undefined;
      reject(new Error("The prompt script timed out."));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      ensureWorker().postMessage({ id, ...request });
    } catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
};
