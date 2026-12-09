// OpenAI-compatible Chat Completions (Ollama, LM Studio, OmniRoute, OpenAI, OpenRouter...).
// Streaming SSE, tool calls accumulated from deltas.

function base(provider) { return (provider.baseUrl || '').replace(/\/+$/, ''); }

function headers(apiKey) {
  const h = { 'content-type': 'application/json' };
  if (apiKey) h.authorization = `Bearer ${apiKey}`;
  return h;
}

function toMessages(system, history) {
  const out = [{ role: 'system', content: system }];
  for (const m of history) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') {
      const msg = { role: 'assistant', content: m.text || '' };
      if (m.toolCalls?.length) {
        msg.tool_calls = m.toolCalls.map(tc => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.input || {}) } }));
      }
      out.push(msg);
    } else if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
  }
  // Small local models often lose the thread after a tool result (some templates even present it
  // as a user message). Remind them, in the request only, what the user actually asked.
  const last = out[out.length - 1];
  if (last?.role === 'tool') {
    const ask = [...history].reverse().find(m => m.role === 'user');
    if (ask) last.content += `\n\n[Not: Bu bir araç sonucudur, kullanıcının mesajı değildir. Kullanıcının isteği: "${String(ask.display ?? ask.text).slice(0, 400)}". Gerekirse başka bir araç çağır; yoksa bu sonuca dayanarak kullanıcıya kendi dilinde kısa ve net cevap ver.]`;
  }
  return out;
}

function userError(msg) { const e = new Error(msg); e.userFacing = true; return e; }

async function readError(res) {
  let t = ''; try { t = await res.text(); } catch {}
  try { const j = JSON.parse(t); t = j.error?.message || j.error || j.message || t; } catch {}
  if (res.status === 401 || res.status === 403) return userError(`Sağlayıcı yetkilendirmeyi reddetti (${res.status}). API anahtarını kontrol et.`);
  if (res.status === 404) return userError(`Model ya da adres bulunamadı (404): ${String(t).slice(0, 200)}`);
  return userError(`Sağlayıcı hata döndürdü (${res.status}): ${String(t).slice(0, 300)}`);
}

/** Strips <think>...</think> reasoning that some local models put inside content. */
function visibleText(raw) { return raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/^\s+/, ''); }

async function runTurn({ provider, apiKey, system, tools, history, signal, onText }) {
  if (!provider.model) throw userError('Bu sağlayıcı için model seçilmemiş. Ayarlar → Model bölümünden bir model seç.');
  const body = { model: provider.model, stream: true, messages: toMessages(system, history) };
  if (tools.length) body.tools = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
  if (typeof provider.temperature === 'number') body.temperature = provider.temperature;

  let res;
  try {
    res = await fetch(`${base(provider)}/chat/completions`, { method: 'POST', headers: headers(apiKey), body: JSON.stringify(body), signal });
  } catch (err) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    throw userError(`${provider.name} sunucusuna bağlanılamadı (${base(provider)}). Çalıştığından emin ol.`);
  }
  if (!res.ok) throw await readError(res);

  const decoder = new TextDecoder();
  let buf = '', raw = '', shown = 0, finish = null;
  const calls = []; // index -> {id, name, args}
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let j; try { j = JSON.parse(data); } catch { continue; }
        if (j.error) throw userError(`Sağlayıcı hatası: ${j.error.message || JSON.stringify(j.error)}`);
        const ch = j.choices?.[0];
        if (!ch) continue;
        const d = ch.delta || {};
        if (typeof d.content === 'string' && d.content) {
          raw += d.content;
          const vis = visibleText(raw);
          // Some local models write tool calls as text; hold such output back until the end.
          if (vis.length > shown && !(tools.length && MAYBE_CALL.test(vis))) { onText?.(vis.slice(shown)); shown = vis.length; }
        }
        for (const tc of d.tool_calls || []) {
          const i = tc.index ?? calls.length;
          calls[i] ||= { id: '', name: '', args: '' };
          if (tc.id) calls[i].id = tc.id;
          if (tc.function?.name) calls[i].name += tc.function.name;
          if (tc.function?.arguments !== undefined) {
            calls[i].args += typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments);
          }
        }
        if (ch.finish_reason) finish = ch.finish_reason;
      }
    }
  } catch (err) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    throw err.userFacing ? err : userError(`Akış kesildi: ${err.message}`);
  }

  const toolCalls = calls.filter(Boolean).map((c, i) => {
    let input, inputError;
    try { input = c.args ? JSON.parse(c.args) : {}; } catch { input = {}; inputError = 'arguments were not valid JSON'; }
    return { id: c.id || `call_${Date.now().toString(36)}_${i}`, name: c.name, input, inputError };
  });
  let text = visibleText(raw);
  if (!toolCalls.length && tools.length) {
    const parsed = textToolCalls(text, new Set(tools.map(t => t.name)));
    if (parsed.calls.length) { toolCalls.push(...parsed.calls); text = parsed.rest; }
  }
  if (text.length > shown && !toolCalls.length) onText?.(text.slice(shown));
  const stop = toolCalls.length ? 'tool_use' : finish === 'length' ? 'max_tokens' : finish === 'content_filter' ? 'refusal' : 'end';
  return { text, toolCalls, stop, raw: null };
}

// Output that starts like JSON / <tool_call> / a code fence is held back until the turn ends.
const MAYBE_CALL = /^\s*(\{|\[\s*\{|<(t(o(o(l(_(c(a(l(l(>)?)?)?)?)?)?)?)?)?)?$|<tool_call>|`{1,3}(json)?\s*(\{|$))/;
const LOOKS_LIKE_CALL = /^\s*(\{\s*"(name|function|tool)"|<tool_call>|```(json)?\s*\{\s*"(name|function|tool)")/;

/** Recover tool calls that a model wrote as JSON text (Hermes <tool_call> tags, fenced or bare JSON). */
function textToolCalls(text, names) {
  const calls = []; let rest = text;
  const take = (jsonStr, whole) => {
    let j; try { j = JSON.parse(jsonStr); } catch { return false; }
    const list = Array.isArray(j) ? j : [j];
    const found = [];
    for (const o of list) {
      const name = o?.name ?? o?.function?.name ?? o?.tool;
      let args = o?.arguments ?? o?.parameters ?? o?.function?.arguments ?? o?.input ?? {};
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch { return false; } }
      if (!names.has(name) || typeof args !== 'object' || Array.isArray(args)) return false;
      found.push({ id: `call_${Date.now().toString(36)}_${calls.length + found.length}`, name, input: args });
    }
    calls.push(...found); rest = rest.replace(whole, ''); return true;
  };
  for (const m of text.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g)) take(m[1], m[0]);
  if (!calls.length) for (const m of text.matchAll(/```(?:json)?\s*([\[{][\s\S]*?[\]}])\s*```/g)) take(m[1], m[0]);
  if (!calls.length) { const t = text.trim(); if (/^[\[{]/.test(t)) take(t, t); }
  if (!calls.length) for (const line of text.split('\n')) { const t = line.trim(); if (/^\{.*\}$/.test(t)) take(t, line); }
  return { calls, rest: rest.trim() };
}

async function listModels(provider, apiKey) {
  let res;
  try { res = await fetch(`${base(provider)}/models`, { headers: headers(apiKey), signal: AbortSignal.timeout(8000) }); }
  catch { throw userError(`${provider.name} adresine ulaşılamadı: ${base(provider)}`); }
  if (!res.ok) throw await readError(res);
  const j = await res.json();
  return (j.data || j.models || []).map(m => m.id || m.name).filter(Boolean).sort();
}

module.exports = { runTurn, listModels, toMessages, textToolCalls, visibleText, readError, userError, MAYBE_CALL };
