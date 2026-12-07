'use strict';

// Just enough of Obsidian's API for the plugin to load and run outside Obsidian.
class Plugin {
  constructor(app) {
    this.app = app;
    this.commands = [];
    this.saved = null;
  }

  async loadData() { return this.data ?? null; }
  async saveData(data) { this.saved = structuredClone(data); }
  addSettingTab() {}
  addCommand(command) { this.commands.push(command); }
  registerEvent() {}
  registerInterval() {}
  unload() { this.onunload?.(); this.unloaded = true; }
}

class Notice {
  static messages = [];

  constructor(message) { Notice.messages.push(message); }
}

class PluginSettingTab {}
class Setting {}
class TFile {}

class FuzzySuggestModal {
  constructor(app) { this.app = app; }
  setPlaceholder() {}
}

const Platform = { isMobile: false };

// Runs at once, as tests needn't wait.
const debounce = (fn) => fn;

module.exports = { FuzzySuggestModal, Notice, Platform, Plugin, PluginSettingTab, Setting, TFile, debounce };
