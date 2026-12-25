import readline from 'readline';

// Chuyển toàn bộ console.log của các module phụ (SQLite/migration) sang stderr
// để stdout CHỈ chứa JSON-RPC hợp lệ cho Claude Desktop / Gemini CLI / Antigravity
const originalLog = console.log;
console.log = (...args: unknown[]) => {
  process.stderr.write(`${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
};
void originalLog;

async function main() {
  const { handleMcpJsonRpc } = await import('./api/mcpService.js');

  const ctx = {
    keyId: 'stdio-local',
    keyName: 'Local Stdio MCP Client',
    scope: (process.env.MCP_ALLOW_WRITE === 'false' ? 'read_only' : 'read_write') as 'read_only' | 'read_write',
    maskPii: process.env.MCP_MASK_PII !== 'false',
  };

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  process.stderr.write(`[PK-BS-Dieu MCP Stdio] Ready (scope=${ctx.scope}, maskPii=${ctx.maskPii})\n`);

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const results = [];
        for (const item of parsed) {
          const res = await handleMcpJsonRpc(item, ctx);
          if (res) results.push(res);
        }
        if (results.length > 0) {
          process.stdout.write(`${JSON.stringify(results)}\n`);
        }
      } else {
        const res = await handleMcpJsonRpc(parsed, ctx);
        if (res) {
          process.stdout.write(`${JSON.stringify(res)}\n`);
        }
      }
    } catch (err: any) {
      const errorPayload = {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: `Parse error: ${err?.message || 'invalid JSON'}` },
      };
      process.stdout.write(`${JSON.stringify(errorPayload)}\n`);
    }
  });

  rl.on('close', () => {
    process.exit(0);
  });
}

main();
