// Claude via the official Anthropic SDK: streaming manual tool loop (one turn per call).
// The agent owns the loop because tool calls need human approval before they run.
const sdk = require('@anthropic-ai/sdk');
const Anthropic = sdk.Anthropic || sdk.default || sdk;

// Models that accept the server-side refusal fallback ("fallbacks: default").
const FALLBACK_MODELS = /^claude-(opus-5(-5)?|fable-5(-[12])?|sonnet-5-5)$/;

function client(provider, apiKey) {
  try {
    return new Anthropic({ apiKey: apiKey || undefined, baseURL: provider.baseUrl || undefined, maxRetries: 2 });
  } catch {
    const e = new Error('Claude için API anahtarı bulunamadı. Ayarlar → Model bölümünden anahtar ekle ya da terminalde `ant auth login` çalıştır.');
    e.userFacing = true;
    throw e;
  }
}

/** Neutral transcript -> Anthropic messages. Assistant turns produced by Claude are replayed
 *  byte-for-byte (thinking / fallback blocks included), so history stays append-only. */
function toMessages(history) {
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const m of history) {
    if (m.role === 'user') push('user', [{ type: 'text', text: m.text }]);
    else if (m.role === 'assistant') {
      const blocks = m.raw?.kind === 'anthropic' ? m.raw.content : [
        ...(m.text ? [{ type: 'text', text: m.text }] : []),
        ...(m.toolCalls || []).map(tc => ({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.input || {} })),
      ];
      push('assistant', blocks);
    } else if (m.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content, ...(m.isError ? { is_error: true } : {}) }]);
    }
  }
  return out;
}

function friendly(err) {
  if (err.userFacing) return err;
  let msg = err.message || String(err);
  if (err instanceof Anthropic.AuthenticationError) msg = 'Claude API anahtarı geçersiz görünüyor (401).';
  else if (err instanceof Anthropic.PermissionDeniedError) msg = 'Bu anahtarın bu modele erişimi yok (403).';
  else if (err instanceof Anthropic.NotFoundError) msg = 'Model bulunamadı (404). Ayarlardan model adını kontrol et.';
  else if (err instanceof Anthropic.RateLimitError) msg = 'Claude hız sınırına takıldı (429). Biraz sonra tekrar dene.';
  else if (err instanceof Anthropic.BadRequestError) msg = 'Claude isteği reddetti (400): ' + msg;
  else if (err instanceof Anthropic.APIConnectionError) msg = 'Claude sunucusuna bağlanılamadı.';
  const e = new Error(msg); e.userFacing = true; e.cause = err;
  return e;
}

async function runTurn({ provider, apiKey, system, tools, history, signal, onText }) {
  const c = client(provider, apiKey);
  const params = {
    model: provider.model,
    max_tokens: 32000,
    system: [{ type: 'text', text: system }],
    messages: toMessages(history),
    cache_control: { type: 'ephemeral' },
  };
  if (tools.length) {
    params.tools = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.schema, eager_input_streaming: true }));
  }
  if (provider.effort && provider.effort !== 'auto') params.output_config = { effort: provider.effort };
  const useFallback = provider.fallbacks !== false && FALLBACK_MODELS.test(provider.model || '');

  for (let attempt = 0; ; attempt++) {
    const stream = useFallback
      ? c.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal })
      : c.messages.stream(params, { signal });
    let streamed = '';
    stream.on('text', (d) => { streamed += d; onText?.(d); });
    let msg;
    try {
      msg = await stream.finalMessage();
    } catch (err) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
      if (err instanceof Anthropic.APIError) throw friendly(err);
      // Unparseable streamed tool input or a dropped connection: re-issue the turn (bounded).
      if (attempt >= 2) throw friendly(err);
      if (streamed) onText?.('\n');
      continue;
    }
    const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    const toolCalls = msg.content.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, input: b.input }));
    const stop = { end_turn: 'end', tool_use: 'tool_use', max_tokens: 'max_tokens', refusal: 'refusal', pause_turn: 'pause', stop_sequence: 'end' }[msg.stop_reason] || 'end';
    return {
      text, toolCalls, stop,
      refusalNote: msg.stop_reason === 'refusal' ? (msg.stop_details?.explanation || '') : '',
      raw: { kind: 'anthropic', content: msg.content },
      usage: msg.usage,
    };
  }
}

async function listModels(provider, apiKey) {
  const c = client(provider, apiKey);
  const ids = [];
  try {
    for await (const m of c.models.list()) { ids.push(m.id); if (ids.length >= 100) break; }
  } catch (err) { throw friendly(err); }
  return ids;
}

module.exports = { runTurn, listModels, toMessages };
