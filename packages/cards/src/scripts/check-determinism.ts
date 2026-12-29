import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { buildRegistry } from "./build-registry.js";

function listFilesRecursive(root: string, current = root): string[] {
  const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(current, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(root, full));
    } else if (entry.isFile()) {
      files.push(relative(root, full).split("\\").join("/"));
    }
  }
  return files;
}

function hashDirectory(dir: string): { digest: string; fileCount: number } {
  const files = listFilesRecursive(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const hash = createHash("sha256");
  for (const relPath of files) {
    hash.update(relPath, "utf8");
    hash.update("\0", "utf8");
    hash.update(readFileSync(join(dir, relPath)));
    hash.update("\0", "utf8");
  }
  return { digest: hash.digest("hex"), fileCount: files.length };
}

function main(): void {
  const dirA = mkdtempSync(join(tmpdir(), "karman-registry-a-"));
  const dirB = mkdtempSync(join(tmpdir(), "karman-registry-b-"));

  try {
    buildRegistry(dirA);
    buildRegistry(dirB);

    const resA = hashDirectory(dirA);
    const resB = hashDirectory(dirB);

    if (resA.digest !== resB.digest || resA.fileCount !== resB.fileCount) {
      throw new Error(
        `Determinism check FAILED! buildA=${resA.digest} (${resA.fileCount} files) !== buildB=${resB.digest} (${resB.fileCount} files)`,
      );
    }

    console.log(
      `[check-determinism] PASS (${resA.fileCount} files, sha256=${resA.digest})`,
    );
  } finally {
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
  }
}

main();
