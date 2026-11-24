/** Re-exports from @chainpe/core plus a small helper (keeps checks.ts imports in one place). */
export * from "@chainpe/core";
import { hexHashToBytes32 } from "@chainpe/core";
import type { Hex } from "viem";
export const hexToBytes32Safe = (h: string): Hex => hexHashToBytes32(h) as Hex;
