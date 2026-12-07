'use strict';

// Notes you haven't opened in a while gather dust in the file explorer and opening one blows it off. Folders of docs
// can gather dust by when they were last changed or reviewed instead, for a team to see what's out of date.
const { FuzzySuggestModal, Notice, Platform, Plugin, PluginSettingTab, Setting, TFile, debounce } = require('obsidian');

// Dusty does all Dusty Notes does so with it on Dusty Notes stays off rather than both dusting each note.
const STEPPED_ASIDE = 'Dusty Notes is off because Dusty is on and does all it does';
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DEFAULT_SETTINGS = {
  dustAfterDays: 30,
  by: 'opened',
  // Folders with their own rules, the deepest winning, like { folder: 'Docs', by: 'changed', dustAfterDays: 90 }.
  rules: [],
  dateProperties: 'reviewed, updated, modified',
  reviewProperty: 'reviewed',
  ownerProperty: 'owner',
  git: false,
  noteDust: true
};
const BY = { opened: 'Opened', changed: 'Changed or reviewed' };
// Dust thickens at these multiples of a rule's dustAfterDays.
const LEVELS = [1, 3, 6];
// A page shows dust from this level so a note you read but never edit isn't always dusty, unless its rule counts by changes.
const PAGE_LEVEL = 2;
// As long as styles.css takes to blow the dust off.
const BLOW_MS = 900;

// How dusty a note last touched then is now: 0 for clean up to 3.
function dustLevel(touched, now, dustAfterDays) {
  const days = (now - touched) / DAY;

  return LEVELS.filter((times) => days >= times * dustAfterDays).length;
}

// The paths of the folders a file is in, the outermost first.
function folderPaths(path) {
  const parts = path.split('/').slice(0, -1);

  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

// The date as YYYY-MM-DD in local time as a property holds it.
function isoDate(date) {
  const pad = (n) => String(n).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// When each file in the vault was last committed by its path in the vault, from one pass over Git's log.
async function gitTimes(base) {
  const { execFile } = require('child_process');
  const git = (args) => new Promise((resolve, reject) => {
    execFile('git', ['-C', base, '-c', 'core.quotepath=off', ...args], { maxBuffer: 512 * 1024 * 1024 }, (error, out) => (error ? reject(error) : resolve(out)));
  });
  const prefix = (await git(['rev-parse', '--show-prefix'])).trim();
  const times = new Map();
  for (const commit of (await git(['log', '--format=%x00%ct', '--name-only', '--', '.'])).split('\0').slice(1)) {
    const [time, ...paths] = commit.split('\n');
    for (const path of paths.filter(Boolean)) {
      const inVault = path.slice(prefix.length);
      if (!times.has(inVault)) times.set(inVault, Number(time) * 1000);
    }
  }
  return times;
}

class DustyNotesPlugin extends Plugin {
  async onload() {
    if (this.manifest?.id !== 'dusty' && this.app.plugins?.enabledPlugins?.has('dusty')) return void new Notice(STEPPED_ASIDE);
    const data = (await this.loadData()) ?? {};
    this.settings = { ...DEFAULT_SETTINGS, ...data.settings };
    // When each note was last opened in milliseconds by its path.
    this.opened = data.opened ?? {};
    // When each file was last committed by its path, with Use Git history on.
    this.committed = new Map();
    this.save = debounce(() => this.saveData({ settings: this.settings, opened: this.opened }), 1000, true);
    this.dustSoon = debounce(() => this.dustExplorer(), 100, true);
    this.readGitSoon = debounce(() => this.readGit(), 10000, true);

    this.addSettingTab(new DustyNotesSettingTab(this.app, this));
    this.addCommand({ id: 'open-dusty-note', name: 'Open a dusty note', callback: () => this.openDustyNote() });
    this.addCommand({ id: 'list-dusty-notes', name: 'List dusty notes', callback: () => new DustyNotesModal(this.app, this).open() });
    this.addCommand({
      id: 'mark-reviewed',
      name: 'Mark this note as reviewed',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (file?.extension !== 'md') return false;

        if (!checking) this.markReviewed(file);
        return true;
      }
    });
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (file instanceof TFile && file.extension === 'md') menu.addItem((item) => item.setTitle('Mark as reviewed').setIcon('check').onClick(() => this.markReviewed(file)));
    }));
    this.registerEvent(this.app.workspace.on('file-open', (file) => file && this.noteOpened(file)));
    this.registerEvent(this.app.workspace.on('editor-change', (editor, info) => info?.file && this.blowPageDust(info.file)));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.notesMoved(oldPath, file.path)));
    this.registerEvent(this.app.vault.on('delete', (file) => this.notesMoved(file.path, null)));
    this.registerEvent(this.app.vault.on('create', () => this.dustSoon()));
    this.registerEvent(this.app.vault.on('modify', () => this.settings.git && this.readGitSoon()));
    this.registerEvent(this.app.metadataCache.on('changed', () => this.dustSoon()));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.dustSoon()));
    this.registerInterval(window.setInterval(() => this.readGit(), HOUR));
    this.app.workspace.onLayoutReady(() => this.readGit());
  }

  onunload() {
    this.titles().forEach(([, el]) => delete el.dataset.dust);
    this.clearNoteDust();
  }

  // Dusty turned on while Dusty Notes runs, which it does all of.
  stepAside() {
    new Notice(STEPPED_ASIDE);
    this.unload();
  }

  // The rule of the deepest folder the note's in, or the vault's.
  ruleFor(path) {
    const inFolder = (rule) => rule.folder && path.startsWith(`${rule.folder.replace(/\/+$/, '')}/`);

    return this.settings.rules.filter(inFolder).sort((a, b) => b.folder.length - a.folder.length)[0] ?? this.settings;
  }

  // The latest of when it changed, by Git where it's committed, a date in its properties, and when it was opened if it's
  // counted by that. Until it's opened with the plugin on a note counts from when it changed.
  touchedAt(file, by = this.ruleFor(file.path).by) {
    const properties = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const dates = this.settings.dateProperties.split(',').map((name) => Date.parse(properties[name.trim()])).filter(Number.isFinite);
    const opened = by === 'opened' ? (this.opened[file.path] ?? 0) : 0;

    return Math.max(this.committed.get(file.path) ?? file.stat.mtime, opened, ...dates);
  }

  // A note with dust: never in its properties never gathers any.
  levelOf(file, now = Date.now(), by) {
    const dust = this.app.metadataCache.getFileCache(file)?.frontmatter?.dust;
    if (dust === 'never' || dust === false) return 0;

    return dustLevel(this.touchedAt(file, by), now, this.ruleFor(file.path).dustAfterDays);
  }

  noteOpened(file) {
    const dusty = this.levelOf(file) > 0;
    this.dustPage(file);
    this.opened[file.path] = Date.now();
    this.save();
    if (this.ruleFor(file.path).by === 'opened') this.clean(file, dusty);
  }

  // A page's dust is by when the note changed or was reviewed whoever opened it.
  dustPage(file) {
    const level = this.levelOf(file, Date.now(), 'changed');
    const from = this.ruleFor(file.path).by === 'changed' ? 1 : PAGE_LEVEL;
    for (const el of this.noteEls(file.path)) {
      if (this.settings.noteDust && level >= from) el.dataset.dust = String(level);
      else delete el.dataset.dust;
    }
  }

  blowPageDust(file) {
    this.noteEls(file.path).filter((el) => el.dataset.dust && !el.classList.contains('dusty-notes-blowing')).forEach((el) => this.blowOff(el));
  }

  clearNoteDust() {
    this.noteEls().forEach((el) => delete el.dataset.dust);
  }

  // Each note view's content element or only those showing the file at the path.
  noteEls(path) {
    return this.app.workspace.getLeavesOfType('markdown')
      .filter((leaf) => leaf.view.file && (!path || leaf.view.file.path === path))
      .map((leaf) => leaf.view.contentEl);
  }

  async markReviewed(file) {
    const dusty = this.levelOf(file) > 0;
    await this.app.fileManager.processFrontMatter(file, (properties) => { properties[this.settings.reviewProperty] = isoDate(new Date()); });
    this.clean(file, dusty);
    this.blowPageDust(file);
  }

  clean(file, dusty) {
    this.titles(file.path).forEach(([, el]) => (dusty ? this.blowOff(el) : delete el.dataset.dust));
    // Its folders are as dusty as their cleanest note so they're clean now too.
    folderPaths(file.path).flatMap((path) => this.titles(path)).filter(([, el]) => el.dataset.dust).forEach(([, el]) => this.blowOff(el));
  }

  blowOff(el) {
    el.classList.add('dusty-notes-blowing');
    window.setTimeout(() => {
      el.classList.remove('dusty-notes-blowing');
      delete el.dataset.dust;
    }, BLOW_MS);
  }

  // Keeps when notes were opened under their new path or forgets them when newPath is null, for a folder too.
  notesMoved(oldPath, newPath) {
    for (const path of Object.keys(this.opened)) {
      if (path !== oldPath && !path.startsWith(`${oldPath}/`)) continue;

      if (newPath) this.opened[newPath + path.slice(oldPath.length)] = this.opened[path];
      delete this.opened[path];
    }
    this.save();
    this.dustSoon();
  }

  // Git sets a file's modified time to when it was checked out so a team's notes count from their last commit.
  async readGit() {
    const base = this.settings.git && !Platform.isMobile && this.app.vault.adapter.getBasePath?.();
    try {
      this.committed = base ? await gitTimes(base) : new Map();
    } catch (error) {
      this.committed = new Map();
      console.warn('Dusty Notes has no Git history so notes count from when their files changed', error);
    }
    this.dustExplorer();
  }

  // Leaves a note blowing its dust off alone, as opening it changes the layout, which dusts the explorer again.
  dustExplorer() {
    const levels = this.dustLevels(Date.now());
    for (const [file, el] of this.titles()) {
      if (el.classList.contains('dusty-notes-blowing')) continue;

      const level = levels.get(file.path);
      if (level) el.dataset.dust = String(level);
      else delete el.dataset.dust;
    }
  }

  // Each note's level and each folder's by path, a folder only as dusty as its cleanest note.
  dustLevels(now) {
    const levels = new Map();
    for (const file of this.app.vault.getMarkdownFiles()) {
      const level = this.levelOf(file, now);
      levels.set(file.path, level);
      folderPaths(file.path).forEach((folder) => levels.set(folder, Math.min(levels.get(folder) ?? level, level)));
    }
    return levels;
  }

  // Each file explorer's [file or folder, title element], or only the one's at the path.
  titles(path) {
    return this.app.workspace.getLeavesOfType('file-explorer').flatMap((leaf) => {
      const items = leaf.view.fileItems ?? {};
      const found = path ? [items[path]] : Object.values(items);

      return found.filter((item) => item?.file).map((item) => [item.file, item.selfEl ?? item.titleEl]);
    });
  }

  // As [file, days since it was touched], the dustiest first.
  dustyNotes() {
    const now = Date.now();

    return this.app.vault.getMarkdownFiles()
      .filter((file) => this.levelOf(file, now) > 0)
      .map((file) => [file, Math.floor((now - this.touchedAt(file)) / DAY)])
      .sort((a, b) => b[1] - a[1]);
  }

  async openDustyNote() {
    const dusty = this.dustyNotes();
    if (!dusty.length) return void new Notice('No dusty notes. Your vault is spotless.');

    await this.app.workspace.getLeaf(false).openFile(dusty[Math.floor(Math.random() * dusty.length)][0]);
  }
}

// The dusty notes to search, the dustiest first, each with the days since it was touched and its owner.
class DustyNotesModal extends FuzzySuggestModal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.setPlaceholder('Dusty notes, the dustiest first');
  }

  getItems() {
    return this.plugin.dustyNotes();
  }

  getItemText([file, days]) {
    const owner = this.app.metadataCache.getFileCache(file)?.frontmatter?.[this.plugin.settings.ownerProperty];

    return [file.path, `${days} days`, owner].filter(Boolean).join(' · ');
  }

  onChooseItem([file]) {
    this.app.workspace.getLeaf(false).openFile(file);
  }
}

class DustyNotesSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  changed() {
    this.plugin.save();
    this.plugin.dustExplorer();
  }

  // A text box of days that sets the rule's when it's a number above 0.
  daysText(rule) {
    return (text) => text.setPlaceholder('Days').setValue(String(rule.dustAfterDays)).onChange((value) => {
      if (!(Number(value) > 0)) return;

      rule.dustAfterDays = Number(value);
      this.changed();
    });
  }

  byDropdown(rule) {
    return (dropdown) => dropdown.addOptions(BY).setValue(rule.by).onChange((value) => {
      rule.by = value;
      this.changed();
    });
  }

  // A text box that sets the setting to what's typed or its default when it's emptied.
  propertyText(name) {
    const { settings } = this.plugin;

    return (text) => text.setValue(settings[name]).onChange((value) => {
      settings[name] = value.trim() || DEFAULT_SETTINGS[name];
      this.changed();
    });
  }

  display() {
    const { containerEl, plugin } = this;
    const { settings } = plugin;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Dust starts after')
      .setDesc(`Days before a note gets dusty. It gets dustier at ${LEVELS.slice(1).join(' and ')} times as long.`)
      .addText(this.daysText(settings));
    new Setting(containerEl)
      .setName('Count from when a note was')
      .setDesc('Opened suits your own notes. Changed or reviewed suits docs.')
      .addDropdown(this.byDropdown(settings));

    new Setting(containerEl).setName('Folders').setHeading();
    settings.rules.forEach((rule, index) => {
      new Setting(containerEl)
        .addText((text) => text.setPlaceholder('Folder, like Docs').setValue(rule.folder).onChange((value) => {
          rule.folder = value.trim();
          this.changed();
        }))
        .addDropdown(this.byDropdown(rule))
        .addText(this.daysText(rule))
        .addExtraButton((button) => button.setIcon('trash').setTooltip('Remove').onClick(() => {
          settings.rules.splice(index, 1);
          this.changed();
          this.display();
        }));
    });
    new Setting(containerEl)
      .setDesc('A folder and the folders in it can have their own rule, like docs that gather dust 90 days after they changed.')
      .addButton((button) => button.setButtonText('Add folder').onClick(() => {
        settings.rules.push({ folder: '', by: 'changed', dustAfterDays: 90 });
        this.changed();
        this.display();
      }));

    new Setting(containerEl)
      .setName('Dust at the top of notes')
      .setDesc(`A note unchanged for ${LEVELS[PAGE_LEVEL - 1]} times as long shows dust above its text until you type in it.`)
      .addToggle((toggle) => toggle.setValue(settings.noteDust).onChange((value) => {
        settings.noteDust = value;
        plugin.save();
        if (!value) plugin.clearNoteDust();
      }));

    new Setting(containerEl).setName('Properties').setHeading();
    new Setting(containerEl)
      .setName('Dates')
      .setDesc('Properties whose date counts as touching the note. Give a note dust: never to keep it clean.')
      .addText(this.propertyText('dateProperties'));
    new Setting(containerEl).setName('Reviewed').setDesc('The property Mark as reviewed sets to today.').addText(this.propertyText('reviewProperty'));
    new Setting(containerEl).setName('Owner').setDesc('The property the list of dusty notes shows beside each.').addText(this.propertyText('ownerProperty'));
    if (Platform.isMobile) return;

    new Setting(containerEl)
      .setName('Use Git history')
      .setDesc('For a vault shared through Git, which resets when files changed. Notes count from their last commit.')
      .addToggle((toggle) => toggle.setValue(settings.git).onChange((value) => {
        settings.git = value;
        plugin.save();
        plugin.readGit();
      }));
  }
}

module.exports = DustyNotesPlugin;
module.exports.dustLevel = dustLevel;
module.exports.gitTimes = gitTimes;
module.exports.DustyNotesModal = DustyNotesModal;
