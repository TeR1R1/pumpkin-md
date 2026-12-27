type TableAdvancedModule = typeof import('./tableAdvancedHelpers');

let tableAdvancedPromise: Promise<TableAdvancedModule> | null = null;
let cachedTableAdvanced: TableAdvancedModule | null = null;

/**
 * Lazily loads `tableAdvancedHelpers` on demand with module-level Promise caching.
 */
export function loadTableAdvancedHelpers(): Promise<TableAdvancedModule> {
  if (cachedTableAdvanced) {
    return Promise.resolve(cachedTableAdvanced);
  }
  if (!tableAdvancedPromise) {
    tableAdvancedPromise = import('./tableAdvancedHelpers')
      .then((mod) => {
        cachedTableAdvanced = mod;
        return mod;
      })
      .catch((err) => {
        tableAdvancedPromise = null;
        throw err;
      });
  }
  return tableAdvancedPromise;
}

export function getCachedTableAdvancedHelpers(): TableAdvancedModule | null {
  return cachedTableAdvanced;
}

export function registerTableAdvancedHelpers(mod: TableAdvancedModule): void {
  cachedTableAdvanced = mod;
}
