const anthropic = require('./anthropic');
const openai = require('./openai');
const ollama = require('./ollama');

function adapter(provider) {
  return provider.type === 'anthropic' ? anthropic : provider.type === 'ollama' ? ollama : openai;
}

module.exports = {
  runTurn: (opts) => adapter(opts.provider).runTurn(opts),
  listModels: (provider, apiKey) => adapter(provider).listModels(provider, apiKey),
};
