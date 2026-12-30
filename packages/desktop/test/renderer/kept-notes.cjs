/** Stands for the Mac's notifications in the hidden app: it keeps them and shows none. */
const { EventEmitter } = require("node:events");

class KeptNote extends EventEmitter {
  static shown = [];
  /** How often macOS was made to ask whether the app may show any. */
  static asked = 0;
  static isSupported() {
    KeptNote.asked++;
    return true;
  }
  constructor({ title, body }) {
    super();
    this.title = title;
    this.body = body;
  }
  show() {
    KeptNote.shown.push(this);
  }
}
module.exports = KeptNote;
