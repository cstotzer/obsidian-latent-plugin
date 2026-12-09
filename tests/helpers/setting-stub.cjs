// A recording `Setting` for the `render` rows of the declarative settings tab: keeps every
// button it was given with its text, style and click handlers.
function recordingSetting() {
  const buttons = [];
  const toggles = [];
  const texts = [];
  const lines = [];
  const areas = [];
  const frames = [];
  const setting = {
    areas,
    /** Runs the animation frames the row's inputs asked for. */
    runFrames() { for (const frame of frames.splice(0)) frame(); },
    buttons,
    toggles,
    texts,
    lines,
    desc: '',
    /** The row's description element: `createDiv` gives a line whose text a test can read. */
    descEl: {
      createDiv(options) {
        const line = { cls: options?.cls, text: '', setText(text) { line.text = text; } };
        lines.push(line);
        return line;
      },
    },
    /** The row's element: the document a file picker would open in. */
    settingEl: { ownerDocument: { name: 'settings window document' } },
    addText(configure) {
      const listeners = {};
      const text = {
        placeholder: '',
        inputEl: {
          value: '',
          addEventListener(type, handler) { (listeners[type] ??= []).push(handler); },
          /** Types text (no event) like a user before leaving the field. */
          type(value) { text.inputEl.value = value; },
          dispatch(type) { for (const handler of listeners[type] ?? []) handler(); },
          focused: false,
          focus() { text.inputEl.focused = true; },
          /** The input's window: animation frames wait until `runFrames()`. */
          win: {
            requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
          },
        },
        setPlaceholder(value) { text.placeholder = value; return text; },
        setValue(value) { text.inputEl.value = value; return text; },
      };
      texts.push(text);
      configure(text);
      return setting;
    },
    /** A text area: like a text field, plus the box's class list and rows. */
    addTextArea(configure) {
      const listeners = {};
      const classes = [];
      const area = {
        placeholder: '',
        setPlaceholder(value) { area.placeholder = value; return area; },
        classes,
        inputEl: {
          value: '',
          rows: 0,
          classList: { add(name) { classes.push(name); } },
          addEventListener(type, handler) { (listeners[type] ??= []).push(handler); },
          type(value) { area.inputEl.value = value; },
          dispatch(type) { for (const handler of listeners[type] ?? []) handler(); },
        },
        setValue(value) { area.inputEl.value = value; return area; },
      };
      areas.push(area);
      configure(area);
      return setting;
    },
    name: undefined,
    setName(text) { setting.name = text; return setting; },
    setDesc(text) { setting.desc = text; return setting; },
    addToggle(configure) {
      const toggle = {
        value: false,
        handlers: [],
        setValue(value) { toggle.value = value; return toggle; },
        onChange(handler) { toggle.handlers.push(handler); return toggle; },
        /** Flips it like a user. */
        flip() {
          toggle.value = !toggle.value;
          for (const handler of toggle.handlers) handler(toggle.value);
        },
      };
      toggles.push(toggle);
      configure(toggle);
      return setting;
    },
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
