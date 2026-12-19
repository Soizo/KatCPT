/** The speech-rule-engine npm main ships no top-level types; declare the API
 * the read-aloud math path uses (ClearSpeak speech from MathML). */
declare module "speech-rule-engine" {
  export function setupEngine(feature: {
    [key: string]: string | boolean;
  }): Promise<string>;
  export function engineReady(): Promise<unknown>;
  export function toSpeech(expr: string): string;
}
