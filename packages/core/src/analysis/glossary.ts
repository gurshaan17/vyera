/**
 * The personal glossary, `~/.vyera/glossary.txt` (spec §5.3): one name or term per line, `#`
 * starts a comment. Transcription is nudged towards these spellings.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { vyeraHome } from "../runtime/index.js";

export const GLOSSARY_FILE = "glossary.txt";

export function parseGlossary(text: string): string[] {
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const term = line.replace(/#.*/, "").trim();
    if (term) seen.add(term);
  }
  return [...seen];
}

export async function readGlossary(
  file = path.join(vyeraHome(), GLOSSARY_FILE),
): Promise<string[]> {
  try {
    return parseGlossary(await readFile(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
