import { createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";

// Both listeners bind to loopback. Only this proxy knows the per-run signing key.
const localSecret = randomBytes(32).toString("hex");
const nextBinary = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const next = spawn(process.execPath, [nextBinary, "dev", "--hostname", "127.0.0.1", "--port", "3001"], {
  stdio: "inherit", env: { ...process.env, SKILLSWAP_LOCAL_PROXY_SECRET: localSecret },
});

function signedHeaders(req) {
  const headers = { ...req.headers };
  delete headers["x-skillswap-dev-ip"];
  delete headers["x-skillswap-dev-time"];
  delete headers["x-skillswap-dev-signature"];
  const ip = req.socket.remoteAddress;
  if (!ip || !req.url || !req.method) throw new Error("Missing local connection details");
  const timestamp = String(Date.now());
  const payload = JSON.stringify([req.method, req.url, ip, timestamp]);
  headers["x-skillswap-dev-ip"] = ip;
  headers["x-skillswap-dev-time"] = timestamp;
  headers["x-skillswap-dev-signature"] = createHmac("sha256", localSecret).update(payload).digest("hex");
  return headers;
}

const proxy = createServer((req, res) => {
  let headers;
  try { headers = signedHeaders(req); } catch { res.writeHead(400).end(); return; }
  const upstream = request({ hostname: "127.0.0.1", port: 3001, path: req.url, method: req.method, headers }, (response) => {
    res.writeHead(response.statusCode ?? 502, response.headers);
    response.pipe(res);
  });
  upstream.on("error", () => { if (!res.headersSent) res.writeHead(503); res.end(); });
  req.pipe(upstream);
});

// Preserve Next's development hot-reload websocket through the loopback proxy.
proxy.on("upgrade", (req, socket, head) => {
  const upstream = connect(3001, "127.0.0.1", () => {
    const headers = signedHeaders(req);
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n`);
    for (const [name, value] of Object.entries(headers)) {
      if (Array.isArray(value)) for (const part of value) upstream.write(`${name}: ${part}\r\n`);
      else if (value !== undefined) upstream.write(`${name}: ${value}\r\n`);
    }
    upstream.write("\r\n");
    if (head.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

proxy.on("error", () => { process.stderr.write("Could not start the local authentication proxy. Check whether port 3000 is available.\n"); next.kill(); process.exitCode = 1; });
next.on("error", () => { process.stderr.write("Could not start the Next.js development server.\n"); proxy.close(); process.exitCode = 1; });
next.on("exit", (code) => { proxy.close(); process.exitCode = code ?? 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { proxy.close(); next.kill(); });
proxy.listen(3000, "127.0.0.1", () => { process.stdout.write("Auth development proxy listening on http://127.0.0.1:3000\n"); });
