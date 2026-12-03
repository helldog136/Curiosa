/** The label key of an identity of the allow-list (claude.ai, chatgpt.com, a program on this computer): the same words on the account page, the approval screen and the lists. */
export const identityKey = (identity: string): string => `connect.identity.${identity === "claude.ai" ? "claude" : identity === "chatgpt.com" ? "chatgpt" : "loopback"}`;
