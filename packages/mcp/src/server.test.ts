import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const server = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/index.js");

describe("the MCP server", { timeout: 30_000 }, () => {
  let client: Client;
  beforeAll(async () => {
    client = new Client({ name: "test", version: "0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [server] }));
  });
  afterAll(() => client.close());

  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    const content = r.content as { type: string; text?: string }[];
    return { isError: r.isError === true, text: content.map((c) => c.text ?? "").join("\n") };
  };

  it("offers the high-level and fine-grained tools", async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "vyera_contact_sheet",
      "vyera_doctor",
      "vyera_job",
      "vyera_make",
      "vyera_project",
      "vyera_render",
      "vyera_skills",
      "vyera_stills",
      "vyera_transcript",
      "vyera_update",
    ]);
  });

  it("lists the bundled skills and gives a skill's recipe", async () => {
    const list = await call("vyera_skills", { action: "list" });
    const names = (JSON.parse(list.text) as { name: string }[]).map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(["base", "backdrop"]));
    const info = await call("vyera_skills", { action: "info", name: "backdrop" });
    expect(info.text).toContain("backdrop/word");
  });

  it("returns failures as readable tool errors", async () => {
    const missing = await call("vyera_transcript", { project: path.join("no", "such.vyera") });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(/project\.json/);
    const job = await call("vyera_job", { jobId: "job_000000000000" });
    expect(job).toEqual({ isError: true, text: 'there is no job "job_000000000000"' });
  });
});
