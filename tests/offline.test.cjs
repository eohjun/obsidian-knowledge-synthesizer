const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');

function load(entry, obsidian = {}) {
  const { outputFiles } = buildSync({
    entryPoints: [entry], bundle: true, write: false,
    format: 'cjs', external: ['obsidian'],
  });
  const mod = {};
  new Function('module', 'require', outputFiles[0].text)(mod, id => {
    assert.equal(id, 'obsidian');
    return obsidian;
  });
  return mod.exports;
}

test('synthesis resolves IDs in one scan, preserving order, duplicates and first hash match', async () => {
  const { SynthesizeNotesUseCase } = load('src/core/application/use-cases/synthesize-notes.ts');
  const { ObsidianNoteRepository } = load('src/adapters/obsidian/obsidian-note-repository.ts');
  const { generateNoteId } = load('src/core/domain/utils/note-id.ts');
  const files = ['Aa.md', 'BB.md', 'topic.md'].map(path => ({ path }));
  assert.equal(generateNoteId('Aa.md'), generateNoteId('BB.md'));
  let scans = 0;
  const repo = new ObsidianNoteRepository({
    vault: { getMarkdownFiles: () => { scans++; return files; }, cachedRead: async f => f.path },
    metadataCache: { getFileCache: () => null },
  });
  const useCase = new SynthesizeNotesUseCase({ generate: async (_, notes) => notes.map(n => n.notePath) }, repo);
  const members = ['topic.md', 'missing.md', 'BB.md', 'topic.md'].map(path => ({ noteId: generateNoteId(path) }));
  const { result } = await useCase.execute({ cluster: { members }, synthesisType: 'summary' });
  assert.deepEqual(result, ['topic.md', 'Aa.md', 'topic.md']);
  assert.equal(scans, 1);
});

test('Gemini URL uses a current provider model even for stale settings', async () => {
  let request;
  const { LLMSynthesisGenerator } = load('src/adapters/llm/llm-synthesis-generator.ts', {
    requestUrl: async req => {
      request = req;
      return { json: { candidates: [{ content: { parts: [{ text: 'ok' }] } }] } };
    },
  });
  const { AI_PROVIDERS } = load('src/core/domain/constants/model-configs.ts');
  const gen = new LLMSynthesisGenerator({ provider: 'gemini', model: 'gpt-5.5', apiKey: 'fixture' });
  assert.equal(await gen.suggestTitle([]), 'ok');
  assert.equal(request.url, AI_PROVIDERS.gemini.endpoint + '/models/' + AI_PROVIDERS.gemini.defaultModel + ':generateContent?key=fixture');
  assert.ok(JSON.parse(request.body).contents.length);
});

test('legacy models migrate without leaking into defaults or keeping a revoked service', async () => {
  const { default: Plugin } = load('src/main.ts', {
    Plugin: class {}, ItemView: class {}, Modal: class {}, PluginSettingTab: class {},
    FuzzySuggestModal: class {}, SuggestModal: class {},
  });
  const plugin = new Plugin();
  plugin.loadData = async () => ({ llmProvider: 'anthropic', model: 'claude-sonnet-4-6', ai: { apiKeys: {} } });
  await plugin.loadSettings();
  assert.equal(plugin.settings.ai.models.claude, 'claude-sonnet-4-6');
  plugin.synthesizeNotesUseCase = {};
  await plugin.initializeServices();
  assert.equal(plugin.synthesizeNotesUseCase, null);
  plugin.loadData = async () => null;
  await plugin.loadSettings();
  assert.equal(plugin.settings.ai.provider, 'openai');
  assert.equal(plugin.settings.ai.models.claude, load('src/core/domain/constants/model-configs.ts').AI_PROVIDERS.claude.defaultModel);
});
