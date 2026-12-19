/** Read-aloud: synthesize speech through the user's OpenAI-compatible
 * /audio/speech endpoint (local or online) and play it. One shared player for
 * the window — starting a new message stops the previous one. The API key comes
 * from the OS keychain; nothing secret enters the document or a transcript. */

import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { getProviderKey, readPrefs, type Prefs } from "./user-data";

type TtsConfig = Prefs["services"]["tts"];

/** Whether read-aloud is usable: enabled and pointed at an endpoint. */
export const isSpeechConfigured = (): boolean => {
  const tts = readPrefs().services.tts;
  return tts.enabled && tts.baseUrl.trim().length > 0;
};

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
      response_format: "mp3",
    }),
  });
  if (!response.ok) throw new Error(`Speech API returned ${response.status}`);
  const buffer = await response.arrayBuffer();
  return new Blob([buffer], { type: "audio/mpeg" });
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
    const blob = await synthesize(text, config);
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
