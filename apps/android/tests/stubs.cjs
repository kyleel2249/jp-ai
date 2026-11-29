// In-memory replacements for the two native modules, so logic runs under plain Node.
const Module = require("node:module");
const secure = new Map();
const storage = new Map();
const stubs = {
  "expo-secure-store": {
    store: secure,
    getItemAsync: async k => secure.get(k) ?? null,
    setItemAsync: async (k, v) => { secure.set(k, v); },
    deleteItemAsync: async k => { secure.delete(k); },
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
module.exports = { secure, storage };
