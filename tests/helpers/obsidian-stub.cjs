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

module.exports = { Plugin };
