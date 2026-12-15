import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

const { APP_URL, CRON_SECRET } = process.env;
let url;
try { url = new URL(APP_URL ?? ""); } catch { throw new Error("A local APP_URL is required."); }
if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password) {
  throw new Error("The manual runner only accepts a local APP_URL.");
}
if (!CRON_SECRET || Buffer.byteLength(CRON_SECRET, "utf8") < 32) throw new Error("CRON_SECRET must be at least 32 bytes.");
try {
  const response = await fetch(new URL("/api/v1/internal/jobs", url), { headers: { Authorization: `Bearer ${CRON_SECRET}` }, redirect: "error" });
  if (!response.ok) throw new Error("Job request failed.");
  const body = await response.json();
  process.stdout.write(`${JSON.stringify(body)}\n`);
} catch {
  process.stderr.write("Email and reminder job failed. Check the server and configuration.\n");
  process.exitCode = 1;
}
