import readline from 'node:readline';

const MCP_URL = process.argv[2] || 'https://ledgerlink-fzqt.onrender.com/mcp';

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

async function forwardMessage(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }

  try {
    const res = await fetch(MCP_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(msg),
    });

    if (res.status === 202 || res.status === 204) {
      return;
    }

    const contentType = res.headers.get('content-type') || '';
    const bodyText = await res.text();
    if (!bodyText.trim()) return;

    if (contentType.includes('text/event-stream')) {
      for (const block of bodyText.split(/\r?\n\r?\n/)) {
        const dataLines = block
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (!dataLines.length) continue;
        const payload = dataLines.join('\n').trim();
        if (payload) {
          process.stdout.write(payload + '\n');
        }
      }
    } else {
      process.stdout.write(JSON.stringify(JSON.parse(bodyText)) + '\n');
    }
  } catch (err) {
    if (msg && msg.id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32603, message: `Bridge error: ${err.message}` },
        }) + '\n'
      );
    }
  }
}

rl.on('line', (line) => {
  forwardMessage(line);
});
