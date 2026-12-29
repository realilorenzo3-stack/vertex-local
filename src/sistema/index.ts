import { windows } from "./windows.ts";
import { macos } from "./macos.ts";
export { ambiente } from "./windows.ts";
export const sistema = process.platform === "win32" ? windows : macos;
