import { validateThreadUrl } from "./config.mjs";

export function assertDedicatedThread(candidateUrl, threadUrl) {
  if (candidateUrl !== validateThreadUrl(threadUrl)) {
    throw new Error("Safety check failed: refusing to operate outside the dedicated E2E thread");
  }
}

export function findNewNativeVoiceMessage(beforeIds, afterMessages) {
  const priorIds = new Set(beforeIds);
  const match = afterMessages.find(
    (message) => !priorIds.has(message.id) && message.hasNativeVoiceMarker,
  );
  if (!match) {
    throw new Error(
      "Voice message send not confirmed: no new Discord message with a native voice/waveform marker appeared",
    );
  }
  return match;
}
