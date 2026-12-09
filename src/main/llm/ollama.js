// Ollama native /api/chat. Used instead of its OpenAI-compatible endpoint because only the
// native API lets us set the context window (Ollama defaults to 4096 tokens, which silently
// cuts off the system prompt and tool results).
const { toMessages: oaMessages, textToolCalls, visibleText, readError, userError, MAYBE_CALL } = require('./openai');

function root(provider) { return (provider.baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '').replace(/\/v1$/, ''); }

function toMessages(system, history) {
  // Same shape as the OpenAI one, but Ollama wants arguments as objects and the tool name on results.
  const names = new Map();
  for (const m of history) if (m.role === 'assistant') for (const tc of m.toolCalls || []) names.set(tc.id, tc.name);
  return oaMessages(system, history).map((m) => {
    if (m.role === 'assistant' && m.tool_calls) return { role: 'assistant', content: m.content, tool_calls: m.tool_calls.map(tc => ({ function: { name: tc.function.name, arguments: JSON.parse(tc.function.arguments || '{}') } })) };
    if (m.role === 'tool') return { role: 'tool', content: m.content, tool_name: names.get(m.tool_call_id) || undefined };
    return m;
  });
}

async function runTurn({ provider, apiKey, system, tools, history, signal, onText }) {
  if (!provider.model) throw userError('Bu sağlayıcı için model seçilmemiş. Ayarlar → Model bölümünden bir model seç.');
  const body = {
    model: provider.model, stream: true, messages: toMessages(system, history),
    options: { num_ctx: Math.max(2048, Math.min(131072, Number(provider.contextLength) || 16384)) },
  };
  if (tools.length) body.tools = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
  if (provider.think === 'off') body.think = false; else if (provider.think === 'on') body.think = true;
  const headers = { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) };

  let res;
  try { res = await fetch(`${root(provider)}/api/chat`, { method: 'POST', headers, body: JSON.stringify(body), signal }); }
  catch {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    throw userError(`Ollama'ya bağlanılamadı (${root(provider)}). Ollama çalışıyor mu?`);
  }
  if (!res.ok) {
    const err = await readError(res);
    if (/does not support tools/i.test(err.message)) err.message = `"${provider.model}" araç kullanmayı desteklemiyor. Ayarlar → Model bölümünden araç destekleyen bir model seç (ör. qwen2.5-coder, qwen3, llama3.1).`;
    throw err;
  }

  const decoder = new TextDecoder();
  let buf = '', raw = '', shown = 0, doneReason = null;
  const calls = [];
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line) continue;
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j.error) throw userError(`Ollama hatası: ${j.error}`);
        const msg = j.message || {};
        if (typeof msg.content === 'string' && msg.content) {
          raw += msg.content;
          const vis = visibleText(raw);
          if (vis.length > shown && !(tools.length && MAYBE_CALL.test(vis))) { onText?.(vis.slice(shown)); shown = vis.length; }
        }
        for (const tc of msg.tool_calls || []) calls.push({ name: tc.function?.name, input: tc.function?.arguments ?? {} });
        if (j.done) doneReason = j.done_reason || 'stop';
      }
    }
  } catch (err) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    throw err.userFacing ? err : userError(`Akış kesildi: ${err.message}`);
  }

  const toolCalls = calls.map((c, i) => {
    let input = c.input, inputError;
    if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = {}; inputError = 'arguments were not valid JSON'; } }
    return { id: `call_${Date.now().toString(36)}_${i}`, name: c.name, input, inputError };
  });
  let text = visibleText(raw);
  if (!toolCalls.length && tools.length) {
    const parsed = textToolCalls(text, new Set(tools.map(t => t.name)));
    if (parsed.calls.length) { toolCalls.push(...parsed.calls); text = parsed.rest; }
  }
  if (text.length > shown && !toolCalls.length) onText?.(text.slice(shown));
  const stop = toolCalls.length ? 'tool_use' : doneReason === 'length' ? 'max_tokens' : 'end';
  return { text, toolCalls, stop, raw: null };
}

async function listModels(provider) {
  let res;
  try { res = await fetch(`${root(provider)}/api/tags`, { signal: AbortSignal.timeout(8000) }); }
  catch { throw userError(`Ollama'ya ulaşılamadı: ${root(provider)}`); }
  if (!res.ok) throw await readError(res);
  const j = await res.json();
  return (j.models || []).map(m => m.name).filter(Boolean).sort();
}

module.exports = { runTurn, listModels, toMessages };
