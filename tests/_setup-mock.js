// Mock du DOM minimal et non-destructif pour permettre le chargement des
// modules frontend (notamment i18n.js qui lit document au top-level) sous Node.
// Lorsqu'il est lancé avec les autres tests, le premier fichier de test a
// déjà défini un document complet ; ce mock ne l'écrase pas.
if (!globalThis.document) {
  globalThis.document = {};
}
const doc = globalThis.document;
if (!doc.querySelector) {
  doc.querySelector = (sel) => (sel === 'meta[name="audiosplit-version"]' ? { content: '1.0.0' } : null);
}
if (!doc.querySelectorAll) doc.querySelectorAll = () => [];
if (!doc.addEventListener) doc.addEventListener = () => {};
if (!doc.removeEventListener) doc.removeEventListener = () => {};
if (!doc.dispatchEvent) doc.dispatchEvent = () => true;
if (!doc.createElement) doc.createElement = () => ({});
if (!doc.createElementNS) doc.createElementNS = () => ({});
if (!doc.body) {
  doc.body = {
    appendChild: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    classList: { add: () => {}, remove: () => {}, contains: () => false },
    style: {},
  };
}
if (!doc.head) {
  doc.head = { appendChild: () => {}, addEventListener: () => {}, removeEventListener: () => {} };
}
if (!globalThis.window) globalThis.window = globalThis;
if (!globalThis.localStorage) {
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
}
