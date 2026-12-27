const { TestEnvironment } = require("jest-environment-node");

/**
 * Node 25 defines a lazy global `localStorage` getter that throws `SecurityError`
 * unless `--localstorage-file` is passed, causing `jest-environment-node` setup to fail.
 * Provide a benign stub when Node omits `--localstorage-file`.
 */
class NodeSafeEnvironment extends TestEnvironment {
  constructor(config, context) {
    try {
      void globalThis.localStorage;
    } catch {
      Object.defineProperty(globalThis, "localStorage", {
        value: undefined,
        configurable: true,
        writable: true,
      });
    }
    try {
      void globalThis.sessionStorage;
    } catch {
      Object.defineProperty(globalThis, "sessionStorage", {
        value: undefined,
        configurable: true,
        writable: true,
      });
    }
    super(config, context);
  }
}

module.exports = NodeSafeEnvironment;

