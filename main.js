'use strict';

// Notes you haven't opened in a while gather dust in the file explorer and opening one blows it off.
const { Notice, Plugin, PluginSettingTab, Setting, debounce } = require('obsidian');

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DEFAULT_SETTINGS = { dustAfterDays: 30 };
// Dust thickens at these multiples of dustAfterDays.
const LEVELS = [1, 3, 6];
// As long as styles.css takes to blow the dust off.
const BLOW_MS = 900;

// How dusty a note last opened or changed then is now: 0 for clean up to 3.
function dustLevel(touched, now, dustAfterDays) {
  const days = (now - touched) / DAY;

  return LEVELS.filter((times) => days >= times * dustAfterDays).length;
}

class DustyNotesPlugin extends Plugin {
  async onload() {
    const data = (await this.loadData()) ?? {};
    this.settings = { ...DEFAULT_SETTINGS, ...data.settings };
    // When each note was last opened in milliseconds by its path.
    this.opened = data.opened ?? {};
    this.save = debounce(() => this.saveData({ settings: this.settings, opened: this.opened }), 1000, true);
    this.dustSoon = debounce(() => this.dustExplorer(), 100, true);

    this.addSettingTab(new DustyNotesSettingTab(this.app, this));
    this.addCommand({ id: 'open-dusty-note', name: 'Open a dusty note', callback: () => this.openDustyNote() });
    this.registerEvent(this.app.workspace.on('file-open', (file) => file && this.noteOpened(file)));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.notesMoved(oldPath, file.path)));
    this.registerEvent(this.app.vault.on('delete', (file) => this.notesMoved(file.path, null)));
    this.registerEvent(this.app.vault.on('create', () => this.dustSoon()));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.dustSoon()));
    this.registerInterval(window.setInterval(() => this.dustExplorer(), HOUR));
    this.app.workspace.onLayoutReady(() => this.dustExplorer());
  }

  onunload() {
    this.titles().forEach(([, el]) => delete el.dataset.dust);
  }

  // A note never opened since the plugin was installed counts from when it last changed.
  levelOf(file, now = Date.now()) {
    const touched = Math.max(this.opened[file.path] ?? 0, file.stat.mtime);

    return dustLevel(touched, now, this.settings.dustAfterDays);
  }

  noteOpened(file) {
    const dusty = this.levelOf(file) > 0;
    this.opened[file.path] = Date.now();
    this.save();
    this.titles(file.path).forEach(([, el]) => (dusty ? this.blowOff(el) : delete el.dataset.dust));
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

  // Leaves a note blowing its dust off alone, as opening it changes the layout, which dusts the explorer again.
  dustExplorer() {
    const now = Date.now();
    for (const [file, el] of this.titles()) {
      if (el.classList.contains('dusty-notes-blowing')) continue;

      const level = file.extension === 'md' ? this.levelOf(file, now) : 0;
      if (level) el.dataset.dust = String(level);
      else delete el.dataset.dust;
    }
  }

  // Each file explorer's [file, title element], or only the file's at the path.
  titles(path) {
    return this.app.workspace.getLeavesOfType('file-explorer').flatMap((leaf) => {
      const items = leaf.view.fileItems ?? {};
      const found = path ? [items[path]] : Object.values(items);

      return found.filter((item) => item?.file?.stat).map((item) => [item.file, item.selfEl ?? item.titleEl]);
    });
  }

  async openDustyNote() {
    const now = Date.now();
    const dusty = this.app.vault.getMarkdownFiles().filter((file) => this.levelOf(file, now) > 0);
    if (!dusty.length) return void new Notice('No dusty notes. Your vault is spotless.');

    await this.app.workspace.getLeaf(false).openFile(dusty[Math.floor(Math.random() * dusty.length)]);
  }
}

class DustyNotesSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName('Dust starts after')
      .setDesc(`Days without opening a note. It gets dustier at ${LEVELS.slice(1).join(' and ')} times as long.`)
      .addText((text) => text.setValue(String(this.plugin.settings.dustAfterDays)).onChange((value) => {
        const days = Number(value);
        if (!(days > 0)) return;

        this.plugin.settings.dustAfterDays = days;
        this.plugin.save();
        this.plugin.dustExplorer();
      }));
  }
}

module.exports = DustyNotesPlugin;
module.exports.dustLevel = dustLevel;
