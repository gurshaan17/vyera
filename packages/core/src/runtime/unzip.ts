/**
 * Extracting a zip archive with nothing but Node (no `unzip` on every Linux, and no npm
 * dependency for one job). Handles stored and deflated entries, zip64, Unix file modes and
 * symlinks. Every path is checked to stay inside the destination.
 *
 * Archives come from pinned, checksum-verified downloads, so CRCs are not checked again.
 */
import { mkdir, open, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { inflateRaw as inflateRawCb } from "node:zlib";

const inflateRaw = promisify(inflateRawCb);

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

interface Entry {
  name: string;
  method: number;
  compressedSize: number;
  offset: number;
  /** Unix mode from the external attributes, or 0 when the archive has none. */
  mode: number;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFDIR = 0o040000;

const u64 = (b: Buffer, at: number) => Number(b.readBigUInt64LE(at));

/** Parse the central directory. */
function readEntries(cd: Buffer, count: number): Entry[] {
  const entries: Entry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (cd.readUInt32LE(p) !== CENTRAL) throw new ZipError("corrupt central directory");
    const madeBy = cd.readUInt16LE(p + 4) >> 8;
    const method = cd.readUInt16LE(p + 10);
    let compressedSize = cd.readUInt32LE(p + 20);
    let size = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const external = cd.readUInt32LE(p + 38);
    let offset = cd.readUInt32LE(p + 42);
    const name = cd.toString("utf8", p + 46, p + 46 + nameLen);
    // Zip64 extra field: the 64-bit values, in order, for each field saturated above.
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = cd.readUInt16LE(e);
      const len = cd.readUInt16LE(e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) {
          size = u64(cd, q);
          q += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(cd, q);
          q += 8;
        }
        if (offset === 0xffffffff) offset = u64(cd, q);
      }
      e += 4 + len;
    }
    entries.push({
      name,
      method,
      compressedSize,
      offset,
      mode: madeBy === 3 ? external >>> 16 : 0,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** The destination path of an entry, or an error if it would land outside `dest`. */
function target(dest: string, name: string): string {
  const clean = name.replace(/\\/g, "/");
  if (clean.startsWith("/") || /^[A-Za-z]:/.test(clean) || clean.split("/").includes("..")) {
    throw new ZipError(`unsafe path in archive: ${name}`);
  }
  const out = path.resolve(dest, clean);
  if (out !== dest && !out.startsWith(dest + path.sep)) {
    throw new ZipError(`unsafe path in archive: ${name}`);
  }
  return out;
}

/** Extract `zip` into the folder `dest` (created if needed). Returns the entries written. */
export async function unzip(zip: string, destDir: string): Promise<string[]> {
  const dest = path.resolve(destDir);
  const fh = await open(zip, "r");
  try {
    const { size } = await fh.stat();
    const read = async (at: number, length: number) => {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await fh.read(buf, 0, length, at);
      if (bytesRead !== length) throw new ZipError("archive is truncated");
      return buf;
    };

    // End of central directory: in the last 22 bytes plus up to 64 KiB of comment.
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = await read(size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new ZipError(`${zip} is not a zip archive`);
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    if (eocd >= 20 && tail.readUInt32LE(eocd - 20) === ZIP64_LOCATOR) {
      const z = await read(u64(tail, eocd - 20 + 8), 56);
      if (z.readUInt32LE(0) !== ZIP64_EOCD) throw new ZipError("corrupt zip64 directory");
      count = u64(z, 32);
      cdSize = u64(z, 40);
      cdOffset = u64(z, 48);
    }

    const entries = readEntries(await read(cdOffset, cdSize), count);
    const written: string[] = [];
    await mkdir(dest, { recursive: true });
    for (const entry of entries) {
      const out = target(dest, entry.name);
      const kind = entry.mode & S_IFMT;
      if (entry.name.endsWith("/") || kind === S_IFDIR) {
        await mkdir(out, { recursive: true });
        continue;
      }
      const local = await read(entry.offset, 30);
      if (local.readUInt32LE(0) !== LOCAL) throw new ZipError(`corrupt entry ${entry.name}`);
      const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      const raw = await read(start, entry.compressedSize);
      let data: Buffer;
      if (entry.method === 0) data = raw;
      else if (entry.method === 8) data = await inflateRaw(raw);
      else throw new ZipError(`${entry.name} uses unsupported compression method ${entry.method}`);

      await mkdir(path.dirname(out), { recursive: true });
      if (kind === S_IFLNK) {
        const link = data.toString("utf8");
        // A link must point inside the archive too.
        target(dest, path.posix.join(path.posix.dirname(entry.name.replace(/\\/g, "/")), link));
        if (process.platform === "win32") await writeFile(out, data);
        else await symlink(link, out);
      } else {
        const mode = entry.mode & 0o777;
        await writeFile(out, data, mode ? { mode } : {});
      }
      written.push(entry.name);
    }
    return written;
  } finally {
    await fh.close();
  }
}
