// Tests only: evaluates JS in the app's page whose URL contains `match` (the app runs with
// POFUDUK_DEBUG_PORT), retrying until the page is there. Prints the value as JSON.
//   node cdp.mjs <port> <url part> <expression> [seconds to wait]
const [port, match, expr, wait = '60'] = process.argv.slice(2);
const end = Date.now() + Number(wait) * 1000;
let target = null;
while (!target && Date.now() < end) {
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.url.includes(match)); } catch {}
  if (!target) await new Promise(r => setTimeout(r, 1000));
}
if (!target) { console.log(JSON.stringify({ error: `no page ${match}` })); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
const reply = await new Promise((resolve) => {
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) resolve(d); };
  ws.onclose = () => resolve({ result: { result: { value: { closed: true } } } });   // the app quit
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
});
console.log(JSON.stringify(reply.result?.result?.value ?? reply.result ?? reply));
ws.close(); process.exit(0);
