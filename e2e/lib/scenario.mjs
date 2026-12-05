import { assertDedicatedThread, findNewNativeVoiceMessage } from "./discord-page.mjs";

function describeSendError(error) {
  if (!error) return "unknown send failure";
  const stage = error.stage ? `${error.stage}: ` : "";
  return `${stage}${error.message || String(error)}`;
}

export async function runVoiceMessageScenario({ driver, threadUrl }) {
  await driver.navigate(threadUrl);

  if (!(await driver.isAuthenticated())) {
    throw new Error("persistent Discord profile is not authenticated; run e2e:login once");
  }
  assertDedicatedThread(driver.currentUrl(), threadUrl);

  const extension = await driver.waitForExtension();
  if (!extension?.ready) {
    throw new Error(`extension is not ready: ${JSON.stringify(extension || null)}`);
  }

  const before = await driver.messages();
  await driver.screenshot("before-send.png");
  if (driver.assertMicPlacement) await driver.assertMicPlacement();
  await driver.startRecording();
  if (driver.assertRecordingControls) await driver.assertRecordingControls();
  const audio = await driver.waitForAudioActivity();
  await driver.stopRecording();
  const sendResult = await driver.waitForSendResult();
  if (!sendResult?.ok) {
    throw new Error(describeSendError(sendResult?.error));
  }

  const after = driver.waitForMessagesAfter
    ? await driver.waitForMessagesAfter(before.map(({ id }) => id))
    : await driver.messages();
  let message = findNewNativeVoiceMessage(
    before.map(({ id }) => id),
    after,
  );
  if (driver.waitForPostedMessage) {
    const posted = await driver.waitForPostedMessage();
    const rendered = after.find(({ id }) => String(id).endsWith(posted.id));
    if (rendered && !rendered.hasNativeVoiceMarker) {
      throw new Error("the exact posted Discord message rendered without a native voice marker");
    }
    message = {
      ...posted,
      hasNativeVoiceMarker: rendered?.hasNativeVoiceMarker ?? posted.hasNativeVoiceMarker,
    };
  }
  if (driver.assertOggAudio) await driver.assertOggAudio(message);
  await driver.screenshot("after-send.png");
  return { extension, audio, message };
}

export async function runDiscardScenario({ driver, threadUrl }) {
  await driver.navigate(threadUrl);
  if (!(await driver.isAuthenticated())) {
    throw new Error("persistent Discord profile is not authenticated; run e2e:login once");
  }
  assertDedicatedThread(driver.currentUrl(), threadUrl);

  const extension = await driver.waitForExtension();
  if (!extension?.ready) throw new Error(`extension is not ready: ${JSON.stringify(extension || null)}`);

  const before = await driver.messages();
  const postsBefore = driver.messagePosts();
  if (driver.assertMicPlacement) await driver.assertMicPlacement();
  await driver.startRecording();
  if (driver.assertRecordingControls) await driver.assertRecordingControls();
  const audio = await driver.waitForAudioActivity();
  await driver.discardRecording();
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const after = await driver.messages();
  const baseline = new Set(before.map(({ id }) => id));
  const newNative = after.filter(({ id, hasNativeVoiceMarker }) => hasNativeVoiceMarker && !baseline.has(id));
  if (driver.messagePosts() !== postsBefore) throw new Error("discard unexpectedly posted a Discord message");
  if (newNative.length) throw new Error("discard unexpectedly rendered a native voice message");
  await driver.screenshot("after-discard.png");
  return { extension, audio, discarded: true };
}
