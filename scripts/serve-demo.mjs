import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";

const root = new URL("../", import.meta.url);
const contentTypes = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
};
const allowed = /^\/(?:index\.html|script\.js|styles\.css|frontend\/[a-z-]+\.mjs|shared\/scheduling\.mjs)$/;

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const file = pathname === "/" ? "/index.html" : pathname;
  if (!allowed.test(file)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const content = await readFile(new URL(file.slice(1), root));
    res.writeHead(200, { "Content-Type": contentTypes[path.extname(file)] }).end(content);
  } catch {
    res.writeHead(404).end();
  }
}).listen(Number(process.argv[2] || 4173), "localhost");
