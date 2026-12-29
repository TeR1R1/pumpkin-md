/**
 * 转义用于 CSS 属性选择器的值，兼容无 CSS.escape 的运行环境。
 */
export function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}
