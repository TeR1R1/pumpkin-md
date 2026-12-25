import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getErrorMessage, getErrorName } from '../src/utils/errorHelpers';

describe('errorHelpers', () => {
  describe('getErrorMessage', () => {
    it('extracts message from Error instances and falls back when empty', () => {
      assert.equal(getErrorMessage(new Error('Invalid regex')), 'Invalid regex');
      assert.equal(getErrorMessage(new Error(''), '默认错误'), '默认错误');
    });

    it('returns non-empty strings directly and falls back for empty string', () => {
      assert.equal(getErrorMessage('权限不足'), '权限不足');
      assert.equal(getErrorMessage('', '默认错误'), '默认错误');
    });

    it('extracts string message field from plain objects', () => {
      assert.equal(getErrorMessage({ message: '文件不存在' }, '默认错误'), '文件不存在');
      assert.equal(getErrorMessage({ message: '' }, '默认错误'), '默认错误');
      assert.equal(getErrorMessage({ message: 123 }, '默认错误'), '默认错误');
    });

    it('falls back safely on null, undefined, numbers, and unknown objects', () => {
      assert.equal(getErrorMessage(null, '未知错误'), '未知错误');
      assert.equal(getErrorMessage(undefined, '未知错误'), '未知错误');
      assert.equal(getErrorMessage(404, '未知错误'), '未知错误');
      assert.equal(getErrorMessage({ code: 'ENOENT' }, '未知错误'), '未知错误');
      assert.equal(getErrorMessage(null), '');
    });
  });

  describe('getErrorName', () => {
    it('extracts name from Error instances and plain objects', () => {
      const err = new TypeError('bad arg');
      assert.equal(getErrorName(err), 'TypeError');
      assert.equal(getErrorName({ name: 'AbortError' }), 'AbortError');
      assert.equal(getErrorName({ name: 'NotFoundError' }), 'NotFoundError');
    });

    it('returns undefined for primitives, null, and non-string name fields', () => {
      assert.equal(getErrorName(null), undefined);
      assert.equal(getErrorName(undefined), undefined);
      assert.equal(getErrorName('AbortError'), undefined);
      assert.equal(getErrorName({ name: 42 }), undefined);
    });
  });
});
