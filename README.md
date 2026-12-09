# Recall

An MCP server that turns Claude into a spaced-repetition tutor. Work in progress.

## Use it with Claude Desktop

Requires Node.js 22 or newer.

```bash
git clone https://github.com/ShyaumBhardwaj/recall-mcp.git
cd recall-mcp
npm install
npm run build
```

Then add Recall to Claude Desktop's config file
(`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS,
`%APPDATA%\Claude\claude_desktop_config.json` on Windows), using the absolute path to your clone:

```json
{
  "mcpServers": {
    "recall": {
      "command": "node",
      "args": ["/absolute/path/to/recall-mcp/dist/index.js"]
    }
  }
}
```

Restart Claude Desktop. Your data lives in `~/.recall/recall.db`; set `RECALL_DB_PATH` in an
`"env"` block to store it elsewhere.
