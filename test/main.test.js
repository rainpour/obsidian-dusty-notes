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

// A vault of notes last changed the days ago, by path, with one file explorer of their titles.
function fakePlugin(daysAgo, data) {
  const files = Object.entries(daysAgo).map(([file, days]) => ({ path: file, extension: file.split('.').pop(), stat: { mtime: NOW - days * DAY } }));
  const items = Object.fromEntries(files.map((file) => [file.path, { file, selfEl: { dataset: {}, classList: new Set() } }]));
  items['Folder'] = { file: { path: 'Folder' }, selfEl: { dataset: {} } };
  Object.values(items).forEach(({ selfEl }) => { if (selfEl.classList) selfEl.classList.contains = selfEl.classList.has; });
  const opened = [];
  const app = {
    vault: { on() {}, getMarkdownFiles: () => files.filter((file) => file.extension === 'md') },
    workspace: {
      on() {},
      onLayoutReady: (fn) => fn(),
      getLeavesOfType: () => [{ view: { fileItems: items } }],
      getLeaf: () => ({ openFile: async (file) => opened.push(file.path) })
    }
  };
  const plugin = new DustyNotes(app);
  plugin.data = data;
  const dust = (file) => items[file].selfEl.dataset.dust;
  return { plugin, items, files, opened, dust };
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
