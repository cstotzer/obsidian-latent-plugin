// A recording `Setting` for the `render` rows of the declarative settings tab: keeps every
// button it was given with its text, style and click handlers.
function recordingSetting() {
  const buttons = [];
  const setting = {
    buttons,
    desc: '',
    setDesc(text) { setting.desc = text; return setting; },
    addButton(configure) {
      const button = {
        text: '',
        style: 'default',
        handlers: [],
        setButtonText(text) { button.text = text; return button; },
        onClick(handler) { button.handlers.push(handler); return button; },
        setCta() { button.style = 'cta'; return button; },
        setWarning() { button.style = 'warning'; return button; },
        setDestructive() { button.style = 'destructive'; return button; },
        click() { for (const handler of button.handlers) handler(); },
      };
      buttons.push(button);
      configure(button);
      return setting;
    },
  };
  return setting;
}

module.exports = { recordingSetting };
