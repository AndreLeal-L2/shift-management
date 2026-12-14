import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const source = new URL("../", import.meta.url);
const target = path.resolve(process.argv[2] || "public-demo");

async function copy(relative) {
  const output = path.join(target, relative);
  await mkdir(path.dirname(output), { recursive: true });
  await copyFile(new URL(relative, source), output);
}

await mkdir(target, { recursive: true });
await Promise.all([
  copy("script.js"),
  copy("styles.css"),
  copy("LICENSE"),
  copy("shared/scheduling.mjs"),
  ...(await readdir(new URL("frontend/", source)))
    .filter((name) => name.endsWith(".mjs"))
    .map((name) => copy("frontend/" + name)),
]);
const html = await readFile(new URL("index.html", source), "utf8");
await writeFile(
  path.join(target, "index.html"),
  html.replace('<html lang="pt-PT">', '<html lang="pt-PT" data-demo="on">'),
);
await writeFile(path.join(target, ".nojekyll"), "");
