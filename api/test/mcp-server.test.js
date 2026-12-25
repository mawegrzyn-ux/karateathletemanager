const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const {
  StdioClientTransport,
} = require("@modelcontextprotocol/sdk/client/stdio.js");
const { tools } = require("../src/mcp/tools");

// npm run mcp: the same tools as Osu has, for another program to use.

test("another program can list Osu's tools and call one", async () => {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(__dirname, "../src/mcp/server.js")],
      stderr: "ignore",
    })
  );
  try {
    const listed = await client.listTools();
    assert.deepEqual(
      listed.tools.map((tool) => tool.name),
      tools.map((tool) => tool.name)
    );
    const { content, isError } = await client.callTool({
      name: "get_current_date",
      arguments: {},
    });
    assert.ok(!isError);
    assert.match(content[0].text, /\d{4}-\d{2}-\d{2}/);
  } finally {
    await client.close();
  }
});
