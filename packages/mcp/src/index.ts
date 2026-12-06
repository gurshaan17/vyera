#!/usr/bin/env node
/**
 * Vyera MCP server: a thin adapter over @vyera/core (spec §6.7). Each tool maps to one core
 * call and has a CLI equivalent. Tools are added here as core gains capabilities.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { doctor, ENGINE_VERSION } from "@vyera/core";

const server = new McpServer({ name: "vyera", version: ENGINE_VERSION });

server.registerTool(
  "vyera_doctor",
  {
    title: "Vyera doctor",
    description:
      "Check that this machine can run Vyera (Node, ffmpeg, ffprobe, whisper.cpp) and which installed skills can run, and why not. Returns a JSON health report.",
    inputSchema: {},
  },
  async () => ({
    content: [{ type: "text", text: JSON.stringify(await doctor()) }],
  }),
);

await server.connect(new StdioServerTransport());
