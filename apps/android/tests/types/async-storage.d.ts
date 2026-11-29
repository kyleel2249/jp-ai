// Minimal types for the logic tests. The app type-check uses the real package types.
declare const storage: {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};
export default storage;
