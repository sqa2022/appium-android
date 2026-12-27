import assert from 'node:assert/strict';
import {once} from 'node:events';
import {before, describe, it} from 'node:test';

import {Chromedriver, type ChromedriverState} from '../../lib/chromedriver.js';
import {install} from '../helpers/install.js';

function buildReqRes(url: string, method: string, body: any): [any, any] {
  const req = {originalUrl: url, method, body};
  const res: any = {};
  res.headers = {};
  res.setHeader = (k: string, v: string) => {
    res.headers[k] = v;
  };
  res.status = (code: number) => {
    res.sentCode = code;
    return {
      json: (body: any) => {
        try {
          body = JSON.parse(body);
        } catch {}
        res.sentBody = body;
      },
    };
  };
  return [req, res];
}

describe('chromedriver', {timeout: 120000}, function () {
  before(install);

  it('should run commands and emit each state while starting, restarting and stopping', async function () {
    const cd = new Chromedriver();
    const states: ChromedriverState[] = [];
    cd.on(Chromedriver.EVENT_CHANGED, ({state}) => states.push(state));

    assert.strictEqual(cd.state, Chromedriver.STATE_STOPPED);
    assert.strictEqual(cd.sessionId(), null);
    try {
      await cd.start({browserName: 'chrome', chromeOptions: {args: ['--headless']}});
      assert.strictEqual(cd.state, Chromedriver.STATE_ONLINE);
      assert.strictEqual(cd.capabilities.loggingPrefs.browser, 'ALL');
      const firstId = cd.sessionId();
      const firstProcess = cd.proc;
      assert.ok(firstId);
      assert.ok(firstProcess?.isRunning);
      assert.strictEqual(firstId, cd.jwproxy.sessionId);

      const url = 'data:text/html,appium';
      assert.strictEqual(await cd.sendCommand('/url', 'POST', {url}), null);
      assert.strictEqual(await cd.sendCommand('/url', 'GET'), url);
      const [req, res] = buildReqRes('/url', 'GET', null);
      await cd.proxyReq(req, res);
      assert.ok(res.headers['content-type'].includes('application/json'));
      assert.strictEqual(res.sentCode, 200);
      assert.strictEqual(res.sentBody.value, url);
      assert.ok(await cd.hasWorkingWebview());

      await cd.restart();
      assert.strictEqual(firstProcess.isRunning, false);
      assert.strictEqual(cd.state, Chromedriver.STATE_ONLINE);
      assert.ok(cd.sessionId());
      assert.notStrictEqual(cd.sessionId(), firstId);
      const secondProcess = cd.proc;
      assert.ok(secondProcess?.isRunning);
      const stopping = cd.stop();
      assert.strictEqual(cd.sessionId(), null);
      await stopping;
      assert.strictEqual(secondProcess.isRunning, false);
    } finally {
      if (cd.proc) {
        await cd.stop();
      }
    }
    assert.strictEqual(cd.state, Chromedriver.STATE_STOPPED);
    assert.strictEqual(cd.sessionId(), null);
    assert.deepStrictEqual(states, [
      Chromedriver.STATE_STARTING,
      Chromedriver.STATE_ONLINE,
      Chromedriver.STATE_RESTARTING,
      Chromedriver.STATE_ONLINE,
      Chromedriver.STATE_STOPPING,
      Chromedriver.STATE_STOPPED,
    ]);
  });

  it('should report a missing binary through both the event and the promise', async function () {
    const cd = new Chromedriver({executable: '/does/not/exist'});
    const error = once(cd, Chromedriver.EVENT_ERROR);
    await assert.rejects(cd.start({}), /Trying to use/);
    const [err] = await error;
    assert.match(err.message, /Trying to use/);
  });

  it('should report a crash during startup', async function () {
    // A directory cannot be opened as a log file, even when running as root.
    const cd = new Chromedriver({logPath: '.'});
    await assert.rejects(cd.start({}), /ChromeDriver crashed during startup/);
    assert.strictEqual(cd.proc, null);
  });

  it('should stop the process when session creation fails', async function () {
    const cd = new Chromedriver();
    await assert.rejects(cd.start({chromeOptions: {badCap: 'foo'}}), /cannot parse capability/);
    assert.strictEqual(cd.proc, null);
  });
});
