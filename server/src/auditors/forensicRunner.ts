import { spawn } from "node:child_process";
import type { ForensicScanResult } from "./types.js";

export function runForensicScanner(
  scriptPath: string,
  options: { doi?: string; xlsxPaths?: string[]; maxFiles?: number; skipNetwork?: boolean; timeoutSec?: number }
): Promise<ForensicScanResult> {
  return new Promise((resolve, reject) => {
    const args = [scriptPath];
    if (options.doi) args.push("--doi", options.doi);
    if (options.xlsxPaths) {
      for (const p of options.xlsxPaths) {
        args.push("--xlsx", p);
      }
    }
    args.push("--max-files", String(options.maxFiles ?? 16));
    args.push("--timeout", String(options.timeoutSec ?? 15));
    if (options.skipNetwork) args.push("--skip-network");

    const proc = spawn("python3", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });
    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`forensic_scan.py exited ${code}: ${stderr.slice(0, 500)}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as ForensicScanResult);
      } catch (err) {
        reject(new Error(`Invalid JSON from forensic_scan.py: ${String(err)}`));
      }
    });
  });
}
