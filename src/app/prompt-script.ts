/** The optional TypeScript variable script runs in an isolated QuickJS/WASM
 * runtime. Sucrase only strips types; QuickJS owns execution, so the host's
 * CSP does not need `unsafe-eval` and the script never sees Tauri, the network
 * or this window. */

import RELEASE_SYNC from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { transform } from "sucrase";
import type { PromptContext } from "./prompt-template";

const MAX_SCRIPT_BYTES = 20_000;
const MAX_OUTPUT_BYTES = 10_000;
const DEFAULT_TIMEOUT_MS = 50;
const MEMORY_LIMIT_BYTES = 16 * 1024 * 1024;
const MAX_STACK_BYTES = 512 * 1024;
const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.]*$/;

export class PromptScriptError extends Error {}

let quickjs: ReturnType<typeof newQuickJSWASMModuleFromVariant> | undefined;
const quickjsModule = () =>
  (quickjs ??= newQuickJSWASMModuleFromVariant(RELEASE_SYNC));

/** What the script sees as `ctx`: plain JSON, no host objects. */
const contextValue = (context: PromptContext) => ({
  agent: { id: context.agentId, name: context.name },
  session: context.sessionId ? { id: context.sessionId } : {},
  today: context.today,
  now: context.now,
  currentDateTime: context.currentDateTime,
  language: context.language,
});

const messageOf = (value: unknown): string =>
  value && typeof value === "object" && "message" in value
    ? String((value as { message: unknown }).message)
    : String(value);

/** Execute one synchronous script and return its flat variable object. */
export const runPromptScript = async (
  code: string,
  context: PromptContext,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Record<string, string>> => {
  if (code.length > MAX_SCRIPT_BYTES)
    throw new PromptScriptError("The prompt script is too long.");

  let source: string;
  try {
    source = transform(
      `function __katcpt_prompt(ctx) {\n"use strict";\n${code}\n}`,
      { transforms: ["typescript"] },
    ).code;
  } catch (error) {
    throw new PromptScriptError(
      `The prompt script has a syntax error: ${messageOf(error)}`,
    );
  }

  const QuickJS = await quickjsModule();
  const started = Date.now();
  const runtime = QuickJS.newRuntime({
    memoryLimitBytes: MEMORY_LIMIT_BYTES,
    maxStackSizeBytes: MAX_STACK_BYTES,
    interruptHandler: () => Date.now() - started > timeoutMs,
  });
  const vm = runtime.newContext();
  try {
    const result = vm.evalCode(
      `${source}\n__katcpt_prompt(${JSON.stringify(contextValue(context))})`,
      "prompt.ts",
    );
    if (result.error) {
      const dumped = vm.dump(result.error);
      result.error.dispose();
      throw new PromptScriptError(
        Date.now() - started > timeoutMs
          ? "The prompt script timed out."
          : `The prompt script failed: ${messageOf(dumped)}`,
      );
    }
    const dumped = vm.dump(result.value);
    result.value.dispose();
    if (!dumped || typeof dumped !== "object" || Array.isArray(dumped))
      throw new PromptScriptError("The prompt script must return an object.");

    const values: Record<string, string> = Object.create(null);
    for (const [name, value] of Object.entries(dumped)) {
      if (!NAME_PATTERN.test(name))
        throw new PromptScriptError(
          `The prompt script returned an invalid variable name: ${name}`,
        );
      if (
        typeof value !== "string" &&
        typeof value !== "number" &&
        typeof value !== "boolean"
      )
        throw new PromptScriptError(
          `The prompt script variable ${name} must be a string, number or boolean.`,
        );
      values[name] = String(value);
    }
    if (JSON.stringify(values).length > MAX_OUTPUT_BYTES)
      throw new PromptScriptError("The prompt script returned too much data.");
    return values;
  } catch (error) {
    if (error instanceof PromptScriptError) throw error;
    throw new PromptScriptError(
      Date.now() - started > timeoutMs
        ? "The prompt script timed out."
        : `The prompt script failed: ${messageOf(error)}`,
    );
  } finally {
    vm.dispose();
    runtime.dispose();
  }
};
