// In-memory replacements for the two native modules, so logic runs under plain Node.
const Module = require("node:module");
const secure = new Map();
const storage = new Map();
// Same rule as expo-secure-store, so an invalid key fails here and not on a phone.
function checkKey(key) {
  if (typeof key !== "string" || !/^[\w.-]+$/.test(key)) throw new Error("Invalid key provided to SecureStore.");
}
const faults = { read: false, write: false, delete: false };
const stubs = {
  "expo-secure-store": {
    store: secure,
    getItemAsync: async k => { checkKey(k); if (faults.read) throw new Error("keystore read"); return secure.get(k) ?? null; },
    setItemAsync: async (k, v) => { checkKey(k); if (faults.write) throw new Error("keystore write"); secure.set(k, v); },
    deleteItemAsync: async k => { checkKey(k); if (faults.delete) throw new Error("keystore delete"); secure.delete(k); },
  },
  "@react-native-async-storage/async-storage": {
    __esModule: true,
    default: {
      store: storage,
      getItem: async k => storage.get(k) ?? null,
      setItem: async (k, v) => { storage.set(k, v); },
    },
  },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return stubs[request] ?? load.call(this, request, ...rest);
};
module.exports = { secure, storage, faults };
