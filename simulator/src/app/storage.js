// Browser storage. It depends on nothing, so the state can read its saved values before any other module runs.

export const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  /** Returns whether it was kept: the browser refuses in private mode or when its space is used up. */
  set(k, v) {
    try {
      localStorage.setItem(k, v);
      return true;
    } catch {
      return false;
    }
  },
};
export function readJson(key) {
  try {
    return JSON.parse(store.get(key) || 'null');
  } catch {
    return null;
  }
}
