/* Applies the saved theme before the first paint. Same-origin file: the CSP forbids inline scripts. */
const root = globalThis.document.documentElement;
const saved = /(?:^|;\s*)agentlab_ui=%7B%22theme%22%3A%22(light|dark|system)%22%7D(?:;|$)/u.exec(globalThis.document.cookie);
const theme = saved === null ? "system" : saved[1];
const isDark = theme === "dark" || (theme === "system" && globalThis.matchMedia("(prefers-color-scheme: dark)").matches);
root.classList.toggle("dark", isDark);
root.style.colorScheme = isDark ? "dark" : "light";
/** @type {Record<string, unknown>} */
const zodConfig = {};
Reflect.set(zodConfig, "jitless", true);
Reflect.set(globalThis, "__zod_globalConfig", zodConfig);
