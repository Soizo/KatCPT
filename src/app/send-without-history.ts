/** One-shot send with earlier history omitted: snapshots composer.runConfig,
 *  sets custom.omitHistory for the synchronous send() call, and restores the
 *  prior runConfig in finally so later sends never inherit omitHistory (queued
 *  submissions capture runConfig synchronously at send()). */

type RunConfigLike = {
  custom?: Record<string, unknown>;
  [key: string]: unknown;
};

export type OmitHistoryComposer = {
  getState(): { runConfig?: RunConfigLike };
  setRunConfig(runConfig: RunConfigLike): void;
  send(): void;
};

export const sendOnceWithoutHistory = (composer: OmitHistoryComposer): void => {
  const previous = composer.getState().runConfig ?? {};
  composer.setRunConfig({
    ...previous,
    custom: { ...(previous.custom ?? {}), omitHistory: true },
  });
  try {
    composer.send();
  } finally {
    composer.setRunConfig(previous);
  }
};
