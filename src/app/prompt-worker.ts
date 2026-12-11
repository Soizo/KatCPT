/** Worker boundary for prompt scripts: QuickJS runs off the UI thread, and a
 * pathological script is stopped by the client terminating this worker. */

import {
  buildVariables,
  resolvePrompt,
  type PromptContext,
  type PromptTemplate,
} from "./prompt-template";
import { errorMessage } from "./error-message";
import { runPromptScript } from "./prompt-script";

type Request = {
  id: number;
  script?: string;
  context: PromptContext;
  template: PromptTemplate;
  system: string;
  reminder?: string;
};

type Scope = {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage: (message: unknown) => void;
};

const scope = self as unknown as Scope;

scope.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  try {
    const vars: Record<string, string> = Object.assign(
      Object.create(null),
      buildVariables(request.context),
    );
    if (request.script)
      Object.assign(
        vars,
        await runPromptScript(request.script, request.context),
      );
    const system = resolvePrompt(request.system, vars, request.template);
    const reminder = request.reminder
      ? resolvePrompt(request.reminder, vars, request.template, true)
      : { text: "", unknown: [] as string[] };
    scope.postMessage({
      id: request.id,
      system: system.text,
      reminder: reminder.text,
      vars,
      unknown: [...new Set([...system.unknown, ...reminder.unknown])],
    });
  } catch (error) {
    scope.postMessage({
      id: request.id,
      error: errorMessage(error),
    });
  }
};
