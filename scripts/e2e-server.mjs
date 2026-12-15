import { spawn } from "node:child_process";
import { config } from "dotenv";
import { isolatedTestDatabaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3217"], {
  stdio: "inherit", env: { ...process.env, DATABASE_URL: isolatedTestDatabaseUrl(process.env.DATABASE_URL), APP_URL: "http://127.0.0.1:3217", JWT_SECRET: "synthetic browser test secret at least 32 bytes" },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => { process.exitCode = code ?? 1; });
