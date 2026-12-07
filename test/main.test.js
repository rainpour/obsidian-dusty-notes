'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');

// The plugin requires 'obsidian', which only Obsidian provides, so it's given the stub instead.
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'obsidian') return path.join(__dirname, 'obsidian.js');
  return resolve.call(this, request, ...rest);
};
globalThis.window = { setInterval: () => 0, setTimeout: (fn) => fn() };

const DustyNotes = require('../main');
const { Notice } = require('./obsidian');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

// A vault of notes last changed the days ago, by path, with one file explorer of their titles and their folders', and their properties.
function fakePlugin(daysAgo, data, properties = {}) {
  const files = Object.entries(daysAgo).map(([file, days]) => ({ path: file, extension: file.split('.').pop(), stat: { mtime: NOW - days * DAY } }));
  const items = Object.fromEntries(files.map((file) => [file.path, { file, selfEl: { dataset: {}, classList: new Set() } }]));
  const folders = files.flatMap(({ path: file }) => file.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/')));
  ['Folder', ...folders].forEach((folder) => { items[folder] = { file: { path: folder }, selfEl: { dataset: {}, classList: new Set() } }; });
  Object.values(items).forEach(({ selfEl }) => { if (selfEl.classList) Object.assign(selfEl.classList, { contains: selfEl.classList.has, remove: selfEl.classList.delete }); });
  const opened = [];
  // The note views open, each with the file it shows.
  const notes = [];
  const app = {
    vault: { on() {}, getMarkdownFiles: () => files.filter((file) => file.extension === 'md'), adapter: {} },
    metadataCache: { on() {}, getFileCache: (file) => (properties[file.path] ? { frontmatter: properties[file.path] } : null) },
    fileManager: { processFrontMatter: async (file, change) => change(properties[file.path] ??= {}) },
    workspace: {
      on() {},
      onLayoutReady: (fn) => fn(),
      getLeavesOfType: (type) => (type === 'markdown' ? notes : [{ view: { fileItems: items } }]),
      getLeaf: () => ({ openFile: async (file) => opened.push(file.path) })
    }
  };
  const plugin = new DustyNotes(app);
  plugin.data = data;
  const dust = (file) => items[file].selfEl.dataset.dust;
  return { plugin, items, files, opened, dust, properties, notes };
}

test('dust thickens at one three and six times the days', () => {
  const level = (days) => DustyNotes.dustLevel(NOW - days * DAY, NOW, 30);
  assert.deepEqual([0, 29, 30, 89, 90, 179, 180, 1000].map(level), [0, 0, 1, 1, 2, 2, 3, 3]);
});

test('dusts notes in the file explorer by when they last changed but not other files or folders', async () => {
  const { plugin, dust } = fakePlugin({ 'Fresh.md': 2, 'Old.md': 40, 'Older.md': 100, 'Oldest.md': 400, 'Photo.png': 400 });
  await plugin.onload();
  assert.deepEqual(['Fresh.md', 'Old.md', 'Older.md', 'Oldest.md', 'Photo.png', 'Folder'].map(dust), [undefined, '1', '2', '3', undefined, undefined]);
});

test('a folder is as dusty as its cleanest note and opening one of its notes blows its dust off', async () => {
  const { plugin, files, dust } = fakePlugin({ 'Attic/Old.md': 400, 'Attic/Box/Older.md': 100, 'Shelf/Old.md': 400, 'Shelf/New.md': 1, 'Shelf/Photo.png': 400 });
  await plugin.onload();
  assert.deepEqual(['Attic', 'Attic/Box', 'Shelf', 'Folder'].map(dust), ['2', '2', undefined, undefined]);
  plugin.noteOpened(files[1]);
  assert.deepEqual(['Attic', 'Attic/Box', 'Attic/Old.md'].map(dust), [undefined, undefined, '3']);
});

test('a note opened since it changed counts from when it was opened', async () => {
  const { plugin, dust } = fakePlugin({ 'Old.md': 400 }, { opened: { 'Old.md': NOW - 5 * DAY } });
  await plugin.onload();
  assert.equal(dust('Old.md'), undefined);
});

test('opening a dusty note blows the dust off and remembers when', async () => {
  const { plugin, files, items, dust } = fakePlugin({ 'Old.md': 400 });
  await plugin.onload();
  const classes = [];
  items['Old.md'].selfEl.classList = { add: (c) => classes.push(`+${c}`), remove: (c) => classes.push(`-${c}`), contains: () => false };
  plugin.noteOpened(files[0]);
  assert.deepEqual(classes, ['+dusty-notes-blowing', '-dusty-notes-blowing']);
  assert.equal(dust('Old.md'), undefined);
  assert.ok(plugin.saved.opened['Old.md'] >= NOW);
});

test("a page's dust is by when its note changed whoever opened it and typing lifts it", async () => {
  const { plugin, files, notes } = fakePlugin({ 'Old.md': 400, 'Middling.md': 40 }, { opened: { 'Old.md': NOW } });
  await plugin.onload();
  const page = (file) => ({ view: { file, contentEl: { dataset: {}, classList: { add() {}, remove() {}, contains: () => false } } } });
  notes.push(page(files[0]), page(files[1]));
  files.forEach((file) => plugin.noteOpened(file));
  assert.deepEqual(notes.map((note) => note.view.contentEl.dataset.dust), ['3', undefined]);
  plugin.blowPageDust(files[0]);
  assert.equal(notes[0].view.contentEl.dataset.dust, undefined);

  plugin.settings.noteDust = false;
  plugin.noteOpened(files[0]);
  assert.equal(notes[0].view.contentEl.dataset.dust, undefined);
});

test("a page shows dust from the first level when its note's rule counts by changes", async () => {
  const rules = [{ folder: 'Docs', by: 'changed', dustAfterDays: 30 }];
  const { plugin, files, notes } = fakePlugin({ 'Docs/Old.md': 40, 'Old.md': 40 }, { settings: { rules } });
  await plugin.onload();
  notes.push(...files.map((file) => ({ view: { file, contentEl: { dataset: {} } } })));
  files.forEach((file) => plugin.dustPage(file));
  assert.deepEqual(notes.map((note) => note.view.contentEl.dataset.dust), ['1', undefined]);
});

test('keeps when notes were opened through a rename and forgets them when deleted, in folders too', async () => {
  const { plugin } = fakePlugin({}, { opened: { 'A.md': 1, 'Folder/B.md': 2, 'Folderish.md': 3 } });
  await plugin.onload();
  plugin.notesMoved('A.md', 'C.md');
  plugin.notesMoved('Folder', 'Moved');
  assert.deepEqual(plugin.saved.opened, { 'C.md': 1, 'Moved/B.md': 2, 'Folderish.md': 3 });
  plugin.notesMoved('Moved', null);
  assert.deepEqual(plugin.saved.opened, { 'C.md': 1, 'Folderish.md': 3 });
});

test('opens a dusty note or says there are none', async () => {
  const { plugin, opened } = fakePlugin({ 'Fresh.md': 1, 'Old.md': 400 });
  await plugin.onload();
  await plugin.openDustyNote();
  assert.deepEqual(opened, ['Old.md']);

  const clean = fakePlugin({ 'Fresh.md': 1 });
  await clean.plugin.onload();
  await clean.plugin.openDustyNote();
  assert.equal(Notice.messages.at(-1), 'No dusty notes. Your vault is spotless.');
});

test('a longer wait before dust leaves more notes clean', async () => {
  const { plugin, dust } = fakePlugin({ 'Old.md': 40 }, { settings: { dustAfterDays: 60 } });
  await plugin.onload();
  assert.equal(dust('Old.md'), undefined);
});

test('dusting the explorer again leaves a note blowing its dust off alone', async () => {
  const { plugin, items, dust } = fakePlugin({ 'Old.md': 400 });
  await plugin.onload();
  items['Old.md'].selfEl.classList.contains = (c) => c === 'dusty-notes-blowing';
  plugin.opened['Old.md'] = NOW;
  plugin.dustExplorer();
  assert.equal(dust('Old.md'), '3');
});

test('a date in its properties counts as touching a note, unless it says dust: never', async () => {
  const { plugin, dust } = fakePlugin({ 'Reviewed.md': 400, 'Updated.md': 400, 'Never.md': 400, 'Old.md': 400 }, undefined, {
    'Reviewed.md': { reviewed: new Date(NOW - 2 * DAY).toISOString().slice(0, 10) },
    'Updated.md': { updated: new Date(NOW - 40 * DAY).toISOString(), reviewed: 'not a date' },
    'Never.md': { dust: 'never' },
    'Old.md': { modified: '2020-01-01' }
  });
  await plugin.onload();
  assert.deepEqual(['Reviewed.md', 'Updated.md', 'Never.md', 'Old.md'].map(dust), [undefined, '1', undefined, '3']);
});

test("a folder's rule counts from when its notes changed, the deepest folder's winning", async () => {
  const rules = [{ folder: 'Docs', by: 'changed', dustAfterDays: 90 }, { folder: 'Docs/API/', by: 'changed', dustAfterDays: 10 }];
  const opened = { 'Docs/Guide.md': NOW, 'Docs/API/Call.md': NOW, 'Note.md': NOW };
  const { plugin, files, dust } = fakePlugin({ 'Docs/Guide.md': 100, 'Docs/API/Call.md': 20, 'Docsish.md': 100, 'Note.md': 100 }, { settings: { rules }, opened });
  await plugin.onload();
  assert.deepEqual(['Docs/Guide.md', 'Docs/API/Call.md', 'Docsish.md', 'Note.md'].map(dust), ['1', '1', '2', undefined]);
  plugin.noteOpened(files[0]);
  assert.equal(dust('Docs/Guide.md'), '1');
});

test('marking a note as reviewed sets its property to today and blows its dust off', async () => {
  const { plugin, files, properties, dust } = fakePlugin({ 'Doc.md': 400 }, { settings: { by: 'changed' } });
  await plugin.onload();
  await plugin.markReviewed(files[0]);
  const today = new Date();
  assert.equal(properties['Doc.md'].reviewed, `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`);
  assert.equal(dust('Doc.md'), undefined);
  assert.equal(plugin.levelOf(files[0]), 0);
});

test('lists dusty notes the dustiest first with their days and owner', async () => {
  const { plugin } = fakePlugin({ 'Fresh.md': 1, 'Old.md': 40, 'Older.md': 400 }, undefined, { 'Older.md': { owner: 'Sam' } });
  await plugin.onload();
  const modal = new DustyNotes.DustyNotesModal(plugin.app, plugin);
  assert.deepEqual(plugin.dustyNotes().map(([file, days]) => [file.path, days]), [['Older.md', 400], ['Old.md', 40]]);
  assert.equal(modal.getItemText(plugin.dustyNotes()[0]), 'Older.md · 400 days · Sam');
});

test("reads when each of the vault's files was last committed, in a vault inside a repository", async () => {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dusty-'));
  const commit = (date, file) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), date);
    execFileSync('git', ['-C', repo, 'add', '-A']);
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', date], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  };
  execFileSync('git', ['init', '-q', repo]);
  commit('2025-01-01T00:00:00Z', 'vault/Docs/Old é.md');
  commit('2025-06-01T00:00:00Z', 'vault/New.md');
  commit('2025-07-01T00:00:00Z', 'vault/Docs/Old é.md');
  commit('2025-08-01T00:00:00Z', 'outside.md');
  const times = await DustyNotes.gitTimes(path.join(repo, 'vault'));
  assert.deepEqual(Object.fromEntries(times), { 'Docs/Old é.md': Date.parse('2025-07-01T00:00:00Z'), 'New.md': Date.parse('2025-06-01T00:00:00Z') });
  fs.rmSync(repo, { recursive: true });
});

test('stays off while Dusty is on, which does all it does, but runs inside Dusty', async () => {
  const { plugin } = fakePlugin({ 'Old.md': 60 });
  plugin.app.plugins = { enabledPlugins: new Set(['dusty']) };
  await plugin.onload();
  assert.equal(plugin.settings, undefined);
  assert.match(Notice.messages.at(-1), /Dusty Notes is off because Dusty is on/);

  const { plugin: inside, dust } = fakePlugin({ 'Old.md': 60 });
  Object.assign(inside, { manifest: { id: 'dusty' } });
  inside.app.plugins = { enabledPlugins: new Set(['dusty']) };
  await inside.onload();
  inside.dustExplorer();
  assert.equal(dust('Old.md'), '1');

  inside.stepAside();
  assert.equal(inside.unloaded, true);
  assert.equal(dust('Old.md'), undefined);
});
