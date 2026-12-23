import { readdirSync } from "node:fs";
import { join } from "node:path";

/** The site's own files under a folder, by the end of their names, tests left out. Paths from the repository's root. */
export function sourceFiles(folder: string, ending: RegExp): string[] {
  return readdirSync(join(process.cwd(), folder), { recursive: true, encoding: "utf8" })
    .map((f) => `${folder}/${f.replaceAll("\\", "/")}`)
    .filter((f) => ending.test(f) && !f.includes(".test.") && !f.startsWith("src/test/"));
}
