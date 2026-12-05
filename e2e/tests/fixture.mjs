// Synthetic IDs for offline mocks only; never a live default.
export const threadUrl = `https://discord.com/channels/${"1".repeat(18)}/${"2".repeat(18)}`;
export const liveEnv = { DISCORD_VMSG_E2E_LIVE: "1", DISCORD_VMSG_E2E_THREAD_URL: threadUrl };
