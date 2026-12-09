const anthropic = require('./anthropic');
const openai = require('./openai');
const ollama = require('./ollama');
const cli = require('./cli');   // subscriptions, through Claude Code and Codex

function adapter(provider) {
  if (cli.TYPES.includes(provider.type)) return cli;
  return provider.type === 'anthropic' ? anthropic : provider.type === 'ollama' ? ollama : openai;
}

module.exports = {
  runTurn: (opts) => adapter(opts.provider).runTurn(opts),
  listModels: (provider, apiKey) => adapter(provider).listModels(provider, apiKey),
};
