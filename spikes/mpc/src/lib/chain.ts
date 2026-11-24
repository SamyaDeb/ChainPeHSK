// Local Hardhat node lifecycle + solc-js compilation of MockUSDC.
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import solc from "solc";
import type { Abi, Hex } from "viem";

export const SPIKE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
    s.on("error", rej);
  });
}

export async function startHardhat(port: number): Promise<ChildProcess> {
  const bin = join(SPIKE_DIR, "node_modules", "hardhat", "internal", "cli", "bootstrap.js");
  const cli = existsSync(bin) ? bin : join(SPIKE_DIR, "node_modules", "hardhat", "internal", "cli", "cli.js");
  const child = spawn(process.execPath, [cli, "node", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: SPIKE_DIR,
    env: { ...process.env, HARDHAT_DISABLE_TELEMETRY_PROMPT: "true", HARDHAT_NETWORK: undefined },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let errBuf = "";
  child.stderr!.on("data", (d) => (errBuf += d));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(`hardhat node exited: ${errBuf}`);
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
      if (r.ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error(`hardhat node did not start: ${errBuf}`);
}

export function compileMockUSDC(): { abi: Abi; bytecode: Hex; solcVersion: string } {
  const src = readFileSync(join(SPIKE_DIR, "contracts", "MockUSDC.sol"), "utf8");
  const input = {
    language: "Solidity",
    sources: { "MockUSDC.sol": { content: src } },
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun", outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const findImports = (p: string) => {
    const f = join(SPIKE_DIR, "node_modules", p);
    return existsSync(f) ? { contents: readFileSync(f, "utf8") } : { error: `not found: ${p}` };
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
  const errs = (out.errors ?? []).filter((e: any) => e.severity === "error");
  if (errs.length) throw new Error(errs.map((e: any) => e.formattedMessage).join("\n"));
  const c = out.contracts["MockUSDC.sol"].MockUSDC;
  return { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, solcVersion: solc.version() };
}
