/** Read-aloud: synthesize speech through the user's OpenAI-compatible
 * /audio/speech endpoint (local or online) and play it. One shared player for
 * the window — starting a new message stops the previous one. The API key comes
 * from the OS keychain; nothing secret enters the document or a transcript. */

import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { errorMessage } from "./error-message";
import { clearSpeechTextCache, prepareSpeechText } from "./speech-text";
import { getProviderKey, readPrefs, type Prefs } from "./user-data";

type TtsConfig = Prefs["services"]["tts"];

/** Whether read-aloud is usable: enabled and pointed at an endpoint. */
export const isSpeechConfigured = (): boolean => {
  const tts = readPrefs().services.tts;
  return tts.enabled && tts.baseUrl.trim().length > 0;
};

/** Synthesized audio cached by spoken text + endpoint settings, so re-reading a
 * message neither re-calls the model for math nor re-synthesizes. Bounded; the
 * settings Clear cache button empties it (and the prepared-text cache). */
const audioCache = new Map<string, Blob>();
const AUDIO_CACHE_MAX = 50;

export const clearSpeechCache = (): void => {
  audioCache.clear();
  clearSpeechTextCache();
};

const audioCacheKey = (text: string, config: TtsConfig): string =>
  `${config.baseUrl}|${config.model}|${config.voice}|${config.format}|${text}`;

const synthesize = async (text: string, config: TtsConfig): Promise<Blob> => {
  const key = config.keyRef ? await getProviderKey(config.keyRef) : null;
  const base = config.baseUrl.trim().replace(/\/+$/, "");
  const response = await tauriFetch(`${base}/audio/speech`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      input: text,
      voice: config.voice,
      response_format: config.format || "wav",
    }),
  });
  if (!response.ok) {
    // Surface the provider's own reason (format, voice, key, length) so a
    // failed call is diagnosable instead of silent.
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Speech API ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`,
    );
  }
  const buffer = await response.arrayBuffer();
  const type = response.headers.get("content-type") || "audio/wav";
  return new Blob([buffer], { type });
};

const synthesizeCached = async (
  text: string,
  config: TtsConfig,
): Promise<Blob> => {
  const key = audioCacheKey(text, config);
  const cached = audioCache.get(key);
  if (cached) return cached;
  const blob = await synthesize(text, config);
  if (audioCache.size >= AUDIO_CACHE_MAX)
    audioCache.delete(audioCache.keys().next().value as string);
  audioCache.set(key, blob);
  return blob;
};

let audio: HTMLAudioElement | null = null;
let objectUrl: string | null = null;
let playingId: string | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

export const subscribeSpeech = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The message currently playing (or loading), else null. A stable primitive
 * snapshot for useSyncExternalStore. */
export const getPlayingSpeech = (): string | null => playingId;

export const stopSpeech = (): void => {
  if (audio) {
    audio.pause();
    audio.removeAttribute("src");
    audio = null;
  }
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
  if (playingId !== null) {
    playingId = null;
    emit();
  }
};

/** Speak a message's text; replaces whatever is playing. The id is marked
 * playing immediately so the menu can offer Stop while the audio loads. */
export const playSpeech = async (
  messageId: string,
  text: string,
): Promise<void> => {
  stopSpeech();
  const config = readPrefs().services.tts;
  if (!config.enabled || !config.baseUrl.trim() || !text.trim()) return;
  playingId = messageId;
  emit();
  try {
    // Strip markdown and speak the math before the TTS call.
    const spoken = await prepareSpeechText(text);
    if (playingId !== messageId) return;
    if (!spoken.trim()) {
      stopSpeech();
      return;
    }
    const blob = await synthesizeCached(spoken, config);
    // A Stop or another message may have landed while the request ran.
    if (playingId !== messageId) return;
    objectUrl = URL.createObjectURL(blob);
    const element = new Audio(objectUrl);
    audio = element;
    const settle = () => {
      if (playingId === messageId) stopSpeech();
    };
    element.addEventListener("ended", settle);
    element.addEventListener("error", settle);
    await element.play();
  } catch (error) {
    if (playingId === messageId) stopSpeech();
    throw error;
  }
};

/** Synthesize and play a short sample through the configured endpoint. Returns
 * null on success or a readable error message, so the settings row can report
 * whether the connection and voice actually work. */
export const runSpeechTest = async (): Promise<string | null> => {
  const config = readPrefs().services.tts;
  if (!config.enabled || !config.baseUrl.trim())
    return "Enable read-aloud and set a base URL first.";
  try {
    await playSpeech("__speech_test__", "Hello! This is a read-aloud test.");
    return null;
  } catch (error) {
    return errorMessage(error);
  }
};
