type IdbDocStoreModule = typeof import('./idbDocStore');

let idbDocStorePromise: Promise<IdbDocStoreModule> | null = null;
let cachedIdbDocStore: IdbDocStoreModule | null = null;

/**
 * 按需加载 `idbDocStore` 并提供模块级 Promise 缓存，避免首屏同步预加载完整 IndexedDB 存储层。
 */
export function loadIdbDocStore(): Promise<IdbDocStoreModule> {
  if (cachedIdbDocStore) {
    return Promise.resolve(cachedIdbDocStore);
  }
  if (!idbDocStorePromise) {
    idbDocStorePromise = import('./idbDocStore')
      .then((mod) => {
        cachedIdbDocStore = mod;
        return mod;
      })
      .catch((err) => {
        idbDocStorePromise = null;
        throw err;
      });
  }
  return idbDocStorePromise;
}
