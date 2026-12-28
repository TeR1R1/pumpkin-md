import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type express from 'express';
import { getErrnoCode, getErrorMessage } from '../server/fsUtils.ts';
import {
  appendVaryAcceptEncoding,
  parseContentLength,
} from '../server/compressionMiddleware.ts';

function createMockResponse(options: {
  headersSent?: boolean;
  initialVary?: string | string[];
}) {
  const headers = new Map<string, string | string[]>();
  if (options.initialVary !== undefined) {
    headers.set('vary', options.initialVary);
  }
  let getHeaderCalls = 0;
  let setHeaderCalls = 0;

  const res = {
    headersSent: options.headersSent ?? false,
    getHeader(name: string) {
      getHeaderCalls += 1;
      return headers.get(name.toLowerCase());
    },
    setHeader(name: string, value: string | string[]) {
      setHeaderCalls += 1;
      headers.set(name.toLowerCase(), value);
      return res;
    },
  } as unknown as express.Response;

  return {
    res,
    getVary: () => headers.get('vary'),
    getCalls: () => ({ getHeaderCalls, setHeaderCalls }),
  };
}

describe('服务端共享工具函数收口验证', () => {
  describe('server/fsUtils: getErrnoCode 与 getErrorMessage', () => {
    it('正确提取 NodeJS.ErrnoException 与普通对象中的错误码', () => {
      const enoent = Object.assign(new Error('no such file'), { code: 'ENOENT' });
      assert.equal(getErrnoCode(enoent), 'ENOENT');
      assert.equal(getErrnoCode({ code: 'EACCES' }), 'EACCES');
      assert.equal(getErrnoCode(new Error('plain error')), undefined);
      assert.equal(getErrnoCode(null), undefined);
      assert.equal(getErrnoCode(undefined), undefined);
    });

    it('正确提取 Error 消息并将非 Error 值转换为字符串', () => {
      assert.equal(getErrorMessage(new Error('磁盘已满')), '磁盘已满');
      assert.equal(getErrorMessage('权限不足'), '权限不足');
      assert.equal(getErrorMessage(404), '404');
      assert.equal(getErrorMessage(null), 'null');
    });
  });

  describe('server/compressionMiddleware: appendVaryAcceptEncoding', () => {
    it('res.headersSent 为 true 时直接返回，不读写响应头', () => {
      const { res, getVary, getCalls } = createMockResponse({
        headersSent: true,
        initialVary: 'Origin',
      });
      appendVaryAcceptEncoding(res);
      assert.equal(getVary(), 'Origin');
      assert.deepEqual(getCalls(), { getHeaderCalls: 0, setHeaderCalls: 0 });
    });

    it('无 Vary 头时设置为 Accept-Encoding', () => {
      const { res, getVary } = createMockResponse({});
      appendVaryAcceptEncoding(res);
      assert.equal(getVary(), 'Accept-Encoding');
    });

    it('已有其他 Vary 头时去重追加 Accept-Encoding', () => {
      const { res, getVary } = createMockResponse({ initialVary: 'Origin, User-Agent' });
      appendVaryAcceptEncoding(res);
      assert.equal(getVary(), 'Origin, User-Agent, Accept-Encoding');
    });

    it('已包含 Accept-Encoding（不区分大小写）或 * 或数组形式时不重复追加', () => {
      const caseInsensitive = createMockResponse({ initialVary: 'Origin, accept-encoding' });
      appendVaryAcceptEncoding(caseInsensitive.res);
      assert.equal(caseInsensitive.getVary(), 'Origin, accept-encoding');
      assert.equal(caseInsensitive.getCalls().setHeaderCalls, 0);

      const wildcard = createMockResponse({ initialVary: '*' });
      appendVaryAcceptEncoding(wildcard.res);
      assert.equal(wildcard.getVary(), '*');
      assert.equal(wildcard.getCalls().setHeaderCalls, 0);

      const arrayVary = createMockResponse({ initialVary: ['Origin', 'Accept-Encoding'] });
      appendVaryAcceptEncoding(arrayVary.res);
      assert.equal(arrayVary.getCalls().setHeaderCalls, 0);
    });
  });

  describe('server/compressionMiddleware: parseContentLength', () => {
    it('接受非负有限整数 number，拒绝负数、小数与非有限数', () => {
      assert.equal(parseContentLength(0), 0);
      assert.equal(parseContentLength(1024), 1024);
      assert.equal(parseContentLength(-1), null);
      assert.equal(parseContentLength(12.5), null);
      assert.equal(parseContentLength(Number.NaN), null);
      assert.equal(parseContentLength(Number.POSITIVE_INFINITY), null);
      assert.equal(parseContentLength(Number.NEGATIVE_INFINITY), null);
    });

    it('接受纯非负整数字符串（允许前后空白），拒绝非纯数字格式', () => {
      assert.equal(parseContentLength('0'), 0);
      assert.equal(parseContentLength('  2048  '), 2048);
      assert.equal(parseContentLength(''), null);
      assert.equal(parseContentLength('   '), null);
      assert.equal(parseContentLength('-5'), null);
      assert.equal(parseContentLength('+10'), null);
      assert.equal(parseContentLength('12.5'), null);
      assert.equal(parseContentLength('1e3'), null);
      assert.equal(parseContentLength('NaN'), null);
      assert.equal(parseContentLength('123abc'), null);
      assert.equal(parseContentLength('9'.repeat(400)), null);
    });

    it('支持 string[] 取首项，空数组与非法首项返回 null', () => {
      assert.equal(parseContentLength(['1024', '2048']), 1024);
      assert.equal(parseContentLength([' 512 ']), 512);
      assert.equal(parseContentLength([]), null);
      assert.equal(parseContentLength(['12.5', '1024']), null);
      assert.equal(parseContentLength(['', '1024']), null);
    });

    it('非法类型安全返回 null', () => {
      assert.equal(parseContentLength(null), null);
      assert.equal(parseContentLength(undefined), null);
      assert.equal(parseContentLength({}), null);
      assert.equal(parseContentLength(true), null);
    });
  });
});
