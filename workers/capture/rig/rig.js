// The editor side of the rig: Monaco with everything that types for you turned off, and the screen
// positions the worker reads. The worker calls `rig.open` once the script has loaded.
/* global monaco, require */
(() => {
  const tab = document.getElementById("tab");
  const pane = document.getElementById("editor");
  // As tall as a whole number of lines, so none is ever cut at the top or the bottom.
  const host = document.getElementById("code");
  const page = document.getElementById("page");
  let editor;
  let model;
  /** The same text, never shown: tokenizing it changes nothing on the screen. */
  let shadow;
  let name;
  /** The model's version and the last line on show whose languages are all in. */
  let inked = { version: undefined, last: 0 };

  const theme = {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "keyword", foreground: "c792ea" },
      { token: "string", foreground: "a5d6a7" },
      { token: "identifier", foreground: "e3e6ed" },
      { token: "number", foreground: "f2b179" },
      { token: "delimiter", foreground: "9aa1ad" },
      { token: "comment", foreground: "6b7280" },
    ],
    colors: {
      "editor.background": "#1b1d23",
      "editor.lineHighlightBackground": "#242833",
      "editorCursor.foreground": "#7aa2ff",
      "editor.selectionBackground": "#334166",
    },
  };

  const options = {
    theme: "rig",
    fontFamily: '"Geist Mono", monospace',
    letterSpacing: 0,
    autoClosingBrackets: "never",
    autoClosingQuotes: "never",
    autoClosingComments: "never",
    autoSurround: "never",
    autoIndent: "none",
    formatOnType: false,
    formatOnPaste: false,
    tabCompletion: "off",
    acceptSuggestionOnEnter: "off",
    acceptSuggestionOnCommitCharacter: false,
    quickSuggestions: false,
    suggestOnTriggerCharacters: false,
    wordBasedSuggestions: "off",
    inlineSuggest: { enabled: false },
    parameterHints: { enabled: false },
    hover: { enabled: false },
    links: false,
    colorDecorators: false,
    codeLens: false,
    lightbulb: { enabled: "off" },
    contextmenu: false,
    minimap: { enabled: false },
    stickyScroll: { enabled: false },
    guides: { indentation: false, bracketPairs: false },
    bracketPairColorization: { enabled: false },
    matchBrackets: "never",
    occurrencesHighlight: "off",
    selectionHighlight: false,
    unicodeHighlight: { ambiguousCharacters: false },
    renderWhitespace: "none",
    renderValidationDecorations: "off",
    renderLineHighlight: "line",
    cursorBlinking: "solid",
    cursorSmoothCaretAnimation: "off",
    cursorWidth: 3,
    smoothScrolling: false,
    scrollBeyondLastLine: false,
    scrollbar: {
      vertical: "hidden",
      horizontal: "hidden",
      handleMouseWheel: false,
      ignoreHorizontalScrollbarInContentHeight: true,
      // A shadow under the tab would read as a line cut in half.
      useShadows: false,
    },
    overviewRulerLanes: 0,
    hideCursorInOverviewRuler: true,
    folding: false,
    glyphMargin: false,
    lineNumbers: "off",
    lineDecorationsWidth: 9,
    fixedOverflowWidgets: true,
    automaticLayout: false,
  };

  // The position of a column (the line's end when absent), in the screen's CSS pixels.
  const point = (line, column) => {
    const max = editor.getModel().getLineMaxColumn(line);
    const at = { lineNumber: line, column: Math.min(column ?? max, max) };
    const position = editor.getScrolledVisiblePosition(at);
    const box = host.getBoundingClientRect();
    return { x: box.left + position.left, y: box.top + position.top, h: position.height };
  };

  window.rig = {
    saving: undefined,
    /** Loads the file and the fonts. `show` puts it on screen, once it is `coloured`. */
    async open(file, fontSize) {
      require.config({ paths: { vs: "monaco/vs" } });
      await new Promise((done) => require(["vs/editor/editor.main"], done));
      // No language service: its squiggles and hints would arrive whenever its worker is ready.
      self.MonacoEnvironment = {
        getWorker: () => new Worker(URL.createObjectURL(new Blob([""]))),
      };
      await document.fonts.load(`${fontSize}px "Geist Mono"`);
      await document.fonts.load(`500 17px "Geist Mono"`);
      name = file;
      const url = `/${file.split("/").map(encodeURIComponent).join("/")}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`the editor's file ${file} answered ${response.status}`);
      const source = await response.text();
      monaco.editor.defineTheme("rig", theme);
      model = monaco.editor.createModel(source, undefined, monaco.Uri.file(file));
      shadow = monaco.editor.createModel(source, model.getLanguageId());
      model.onDidChangeContent((change) => shadow.applyEdits(change.changes));
      model.updateOptions({
        tabSize: 2,
        insertSpaces: true,
        trimAutoWhitespace: false,
        // The editor's own option does not reach a model that already exists.
        bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
      });
    },
    /**
     * Whether the lines that can be shown have what colours them; asked again until they do.
     * Tokenizing them loads what they hold, and colouring no text then resolves once all that was
     * met is in. The first time it goes through the whole file, so a scroll meets nothing new. It is
     * done to the copy: the editor's own tokens come when Monaco makes them, on the film's clock.
     */
    async coloured() {
      const version = model.getVersionId();
      const shown = editor?.getVisibleRanges().at(-1)?.endLineNumber;
      const last = Math.min(model.getLineCount(), shown ?? model.getLineCount());
      // An edit may bring a language into lines further down, met when a scroll gets there.
      if (version === inked.version && last <= inked.last) return true;
      const language = model.getLanguageId();
      // A language inside another inside a third is met only once the one around it is in.
      for (let depth = 0; depth < 3; depth++) {
        await monaco.editor.colorize("", language, {});
        shadow.tokenization.forceTokenization(last);
      }
      // JSON's colouring comes with its language service instead, which says nothing of itself.
      if (language === "json" && !monaco.editor.tokenize("{}", language)[0][0].type) return false;
      inked = { version, last };
      return true;
    },
    /** Past Monaco's own size limit no text is coloured. */
    plain: () => model.isTooLargeForTokenization(),
    /** Creates the editor, and returns the height of a capital letter in CSS pixels. */
    show(fontSize) {
      const lineHeight = Math.round(fontSize * 1.4);
      host.style.height = `${Math.floor((pane.clientHeight - 24) / lineHeight) * lineHeight}px`;
      editor = monaco.editor.create(host, {
        ...options,
        model,
        fontSize,
        lineHeight,
      });
      monaco.editor.remeasureFonts();
      document.getElementById("name").textContent = name.split("/").pop();
      model.onDidChangeContent(() => tab.classList.add("changed"));
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        window.rig.saving = save();
      });
      const context = document.createElement("canvas").getContext("2d");
      context.font = `${fontSize}px "Geist Mono"`;
      return context.measureText("H").actualBoundingBoxAscent;
    },
    /** (Re)loads the film's page and waits for it and its fonts. */
    async load() {
      const loaded = new Promise((done) => page.addEventListener("load", done, { once: true }));
      page.src = "/";
      await loaded;
      await page.contentDocument.fonts.ready;
    },
    lines: () => editor.getModel().getLineCount(),
    point,
    /** The box around whole lines, as wide as the longest of them. */
    box(from, to) {
      const top = point(from, 1);
      const bottom = point(to, 1);
      let right = top.x;
      for (let line = from; line <= to; line++) right = Math.max(right, point(line).x);
      return { x: top.x, y: top.y, w: right - top.x, h: bottom.y + bottom.h - top.y };
    },
    /** The editor's own area on the screen. */
    area() {
      const box = host.getBoundingClientRect();
      return { x: box.left, y: box.top, w: box.width, h: box.height };
    },
    focused: () => editor.hasTextFocus(),
    caret() {
      const position = editor.getPosition();
      return point(position.lineNumber, position.column);
    },
    scrollTop: () => editor.getScrollTop(),
    topOfLine: (line) =>
      Math.max(
        0,
        Math.min(
          editor.getTopForLineNumber(line),
          editor.getScrollHeight() - editor.getLayoutInfo().height,
        ),
      ),
    setScrollTop: (top) => editor.setScrollTop(top),
  };

  async function save() {
    const response = await fetch("save", { method: "POST", body: editor.getValue() });
    if (!response.ok) {
      throw new Error(`${name} could not be saved (status ${response.status}): is it read-only?`);
    }
    tab.classList.remove("changed");
    await window.rig.load();
  }
})();
