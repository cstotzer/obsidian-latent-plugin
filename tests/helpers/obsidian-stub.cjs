// A stand-in for the `obsidian` module in tests. It holds only what the code under test
// imports; add to it when a change imports more, never ahead of use.
class Plugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
  }
  onload() {}
  onunload() {}
}

// The settings tab: records how often the tab was re-rendered (`update`) or its visible and
// disabled predicates were re-evaluated (`refreshDomState`).
class PluginSettingTab {
  constructor(app, plugin) {
    this.app = app;
    this.plugin = plugin;
    this.updates = 0;
    this.refreshes = 0;
  }
  update() { this.updates++; }
  refreshDomState() { this.refreshes++; }
}

// A notice records its message in `Notice.shown`; tests clear it with `Notice.shown.length = 0`.
class Notice {
  constructor(message) {
    Notice.shown.push(message);
  }
}
Notice.shown = [];

// A desktop app by default; tests set `Platform.isDesktopApp` for mobile.
const Platform = { isDesktopApp: true };

module.exports = { Plugin, PluginSettingTab, Notice, Platform };
