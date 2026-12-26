import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const cwd = mkdtempSync(join(tmpdir(), "order-sync-"));
const run = (bin, args, dir = cwd) =>
  execFileSync(bin, args, { cwd: dir, encoding: "utf8" });
try {
  const [pack] = JSON.parse(
    run(
      "npm",
      ["pack", "--json", "--silent", "--pack-destination", cwd],
      process.cwd(),
    ),
  );
  const archive = join(cwd, pack.filename);
  const files = run("tar", ["-tzf", archive]).trim().split("\n");
  for (const name of [
    "dist/index.js",
    "dist/index.d.ts",
    "dist/cli.js",
    "LICENSE",
    "README.md",
    "package.json",
  ]) {
    assert.ok(files.includes("package/" + name), "Missing " + name);
  }
  for (const file of files)
    assert.match(
      file,
      /^package\/(?:LICENSE|README\.md|package\.json|examples\/[\w-]+\.(?:json|yaml)|dist\/(?:venues\/)?[\w-]+\.(?:js|d\.ts))$/,
    );
  run("tar", ["-xzf", archive]);
  for (const file of files) {
    const contents = readFileSync(join(cwd, file), "utf8");
    assert.ok(!contents.includes(process.cwd()), "Local directory in " + file);
    assert.doesNotMatch(
      contents,
      /\/(?:work[ s]?pace|home|Users|tmp)\/|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?(?:secret|key)|passphrase|privateKey|password|token)["']?\s*[:=]\s*["'][^"'\s]{6,}["']/i,
      "Sensitive content in " + file,
    );
  }
  writeFileSync(join(cwd, "package.json"), '{"private":true}');
  run("npm", [
    "install",
    "--no-fund",
    "--no-audit",
    "--ignore-scripts",
    archive,
  ]);
  assert.match(
    run("node_modules/.bin/declarative-order-sync", ["--help"]),
    /Dry run/,
  );
  run(process.execPath, [
    "--input-type=module",
    "-e",
    "import {plan,sync,prune,exchanges} from 'declarative-order-sync'; if(exchanges.length!==10||![plan,sync,prune].every(x=>typeof x==='function'))process.exit(1)",
  ]);
  console.log(
    pack.filename,
    files.length + " files. Contents, installation, CLI and ESM import passed.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
