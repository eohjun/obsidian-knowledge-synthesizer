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

test('Gemini migrates Flash and sends the key only in headers', async () => {
  let request;
  const { LLMSynthesisGenerator } = load('src/adapters/llm/llm-synthesis-generator.ts', {
    requestUrl: async req => {
      request = req;
      return { json: { candidates: [{ content: { parts: [{ text: 'ok' }] } }] } };
    },
  });
  const { AI_PROVIDERS } = load('src/core/domain/constants/model-configs.ts');
  const gen = new LLMSynthesisGenerator({ provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'fixture' });
  assert.equal(await gen.suggestTitle([]), 'ok');
  assert.equal(request.url, AI_PROVIDERS.gemini.endpoint + '/models/' + AI_PROVIDERS.gemini.defaultModel + ':generateContent');
  assert.equal(request.headers['x-goog-api-key'], 'fixture');
  assert.ok(JSON.parse(request.body).contents.length);
});

test('legacy models migrate without leaking into defaults or keeping a revoked service', async () => {
  const { default: Plugin } = load('src/main.ts', {
    Plugin: class {}, ItemView: class {}, Modal: class {}, PluginSettingTab: class {},
    FuzzySuggestModal: class {}, SuggestModal: class {},
  });
  const plugin = new Plugin();
  plugin.loadData = async () => ({ llmProvider: 'anthropic', model: 'claude-sonnet-4-6', ai: { apiKeys: {} } });
  let saved;
  plugin.saveData = async data => { saved = structuredClone(data); };
  await plugin.loadSettings();
  assert.equal(saved.ai.models.claude, 'claude-sonnet-5-5');
  assert.equal(plugin.settings.ai.models.claude, 'claude-sonnet-5-5');
  plugin.synthesizeNotesUseCase = {};
  await plugin.initializeServices();
  assert.equal(plugin.synthesizeNotesUseCase, null);
  plugin.loadData = async () => null;
  await plugin.loadSettings();
  assert.equal(plugin.settings.ai.provider, 'openai');
  assert.equal(plugin.settings.ai.models.claude, load('src/core/domain/constants/model-configs.ts').AI_PROVIDERS.claude.defaultModel);
});

test('Grok retains non-reasoning through restart and rejects a truncated title', async () => {
  const { migrateSavedModels } = load('src/core/domain/constants/model-configs.ts');
  const ai = { models: { grok: 'grok-4-1-fast-non-reasoning', openai: 'custom' } };
  assert.equal(migrateSavedModels(ai), true);
  const saved = JSON.parse(JSON.stringify(ai));
  assert.equal(migrateSavedModels(saved), false);
  assert.equal(saved.models.openai, 'custom');
  let request;
  const { LLMSynthesisGenerator } = load('src/adapters/llm/llm-synthesis-generator.ts', {
    requestUrl: async req => {
      request = req;
      return { json: { choices: [{ finish_reason: 'length', message: { content: 'partial' } }] } };
    },
  });
  const gen = new LLMSynthesisGenerator({
    provider: 'grok', apiKey: 'fixture', model: saved.models.grok, reasoningEffort: saved.grokReasoningEffort,
  });
  await assert.rejects(gen.suggestTitle([]), /Incomplete/);
  assert.equal(JSON.parse(request.body).reasoning_effort, 'none');
  assert.equal(JSON.parse(request.body).model, 'grok-4.3');
});

test('synthesis preserves occupied paths and opens and reports the new file', async () => {
  const notices = [];
  const host = {
    normalizePath: path => path, ItemView: class {},
    Notice: class { constructor(text) { notices.push(text); } },
  };
  const { SynthesisView } = load('src/views/synthesis-view.ts', host);
  const { SynthesizeNotesUseCase } = load('src/core/application/use-cases/synthesize-notes.ts');
  const { ObsidianNoteRepository } = load('src/adapters/obsidian/obsidian-note-repository.ts', host);
  const files = new Map([['Out/Example.md', 'original'], ['Out/Example (1).md', 'unindexed']]);
  const opened = [];
  const app = {
    vault: {
      getAbstractFileByPath: path => path === 'Out' || path === 'Out/Example.md',
      getFileByPath: path => files.has(path) && { path },
      adapter: {
        exists: async path => files.has(path),
        write: async (path, text) => files.set(path, text),
      },
      create: async (path, text) => {
        if (path === 'Out/Example (2).md') files.set(path, 'synced during creation');
        if (files.has(path)) throw new Error('File already exists');
        files.set(path, text);
        return { path };
      },
    },
    workspace: { getLeaf: () => ({ openFile: file => opened.push(file.path) }) },
  };
  const useCase = new SynthesizeNotesUseCase(null, new ObsidianNoteRepository(app));
  const result = {
    title: 'Example?', content: 'fresh', createdAt: new Date(), synthesisType: 'summary',
    sourceNoteLinks: [], suggestedTags: [],
  };
  useCase.execute = async () => ({ result });
  const view = new SynthesisView({}, { synthesizeNotesUseCase: useCase, settings: { outputFolder: 'Out' } });
  view.app = app;
  await view.synthesize({}, 'summary');
  assert.equal(files.get('Out/Example.md'), 'original');
  assert.equal(files.get('Out/Example (1).md'), 'unindexed');
  assert.equal(files.get('Out/Example (2).md'), 'synced during creation');
  assert.match(files.get('Out/Example (3).md'), /fresh$/);
  assert.deepEqual(opened, ['Out/Example (3).md']);
  assert.ok(notices.at(-1).includes(opened[0]));
  assert.equal(await useCase.saveResult({ ...result, title: 'Free' }, 'Out'), 'Out/Free.md');
  app.vault.create = async () => { throw new Error('Permission denied'); };
  await assert.rejects(useCase.saveResult(result, 'Out'), /Permission denied/);
});
