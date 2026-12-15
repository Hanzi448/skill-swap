import { config } from "dotenv";
import { spawn } from "node:child_process";
import { isolatedTestDatabaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
const env = { ...process.env, DATABASE_URL: isolatedTestDatabaseUrl(process.env.DATABASE_URL), APP_URL: "http://127.0.0.1:3217", JWT_SECRET: "synthetic browser test secret at least 32 bytes" };
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3217"], { env, stdio: "inherit" });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
process.on("SIGINT", () => { child.kill("SIGINT"); });
process.on("SIGTERM", () => { child.kill("SIGTERM"); });
