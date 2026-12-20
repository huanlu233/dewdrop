export const C = {
  paper: "#ffffff", subtle: "#fafafa", hover: "#f4f4f5", ink: "#111111",
  secondary: "#52525b", muted: "#71717a", line: "#e4e4e7", chrome: "#f6f8fa",
};
export const row = { flexDirection: "row", alignItems: "center" } as const;
export const focus = { outlineWidth: 2, outlineColor: C.ink, outlineOffset: 2 };
export const center = { ...row, justifyContent: "center", cursor: "pointer" } as const;
export const body = { color: C.secondary, fontSize: 13, lineHeight: 20 };
export const mono = { color: C.muted, fontSize: 12, lineHeight: 16, fontFamily: "JetBrains Mono, Consolas, monospace" };
