import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostDevices, isHostSession, sessionRejections } from './session-rejections.ts';

// The recorded misreadings (2026-11-18, 11-19 and 2026-12-20, three of the 65 cases with a listed rejection): a host's shell printed a Python
// traceback, which names the source line and puts a caret under it, and the line was listed as a command the device refused. Names, paths and
// lines here are synthetic; the shape is the recorded one.
const TRACEBACK = ['server231# nohup python3 -u probe.py 20 &', '[1] 4242', 'server231# sleep 6;cat out.log', '  File "probe.py", line 34', '    if ready and not done:', '    ^', 'IndentationError: unexpected indent', 'server231# '].join('\n');
const DEVICE = 'seat#widget sync to peer-b\n\nwidget sync to peer-b \n^\nseat#\n';
const profile = (hosts: unknown) => new TextEncoder().encode(JSON.stringify({ schema: 'profile@1', seats: [{ object: 'SEAT_0', device: 'seat0', ordinal: 0 }], hosts }));
const HOSTS = [{ object: 'server231', method: 'cmd', device: 'server231' }, { object: 'test_env', method: 'routerb', device: 'routerb' }];

test('a session of a host the profile registers is not read for the device syntax rejections a caret stands for', () => {
  const hosts = hostDevices(profile(HOSTS));
  const sessions = [{ name: 'server231.txt', text: TRACEBACK }, { name: 'seat_192.0.2.10.txt', text: DEVICE }];
  assert.deepEqual(sessionRejections(sessions, hosts), [{ session: 'seat_192.0.2.10.txt', command: 'widget sync to peer-b', token: 'widget', prompt: 'seat#' }]);
  assert.equal(sessionRejections([{ name: 'server231.txt', text: DEVICE }], hosts).length, 0, 'what decides is the registered kind of the session, not the lines in it');
});

test('a session no host is registered for is read as before, and so is every session when the profile gives no host', () => {
  assert.equal(sessionRejections([{ name: 'server231.txt', text: TRACEBACK }], hostDevices(profile([]))).length, 1);
  assert.equal(sessionRejections([{ name: 'server231.txt', text: TRACEBACK }], hostDevices(new TextEncoder().encode('not json'))).length, 1);
  assert.equal(sessionRejections([{ name: 'server232.txt', text: TRACEBACK }], hostDevices(profile(HOSTS))).length, 1, 'a host the profile does not name is not guessed');
});

test('the session of a host carries the name of its device, whatever the case of the letters', () => {
  const hosts = hostDevices(profile(HOSTS));
  assert.deepEqual([...hosts].sort(), ['routerb', 'server231']);
  assert.ok(isHostSession('RouterB.txt', hosts));
  assert.ok(isHostSession('server231.txt', hosts));
  assert.ok(!isHostSession('seat_192.0.2.10.txt', hosts));
  assert.ok(!isHostSession('server231.txt.bak', hosts), 'only the whole name of a session file');
  assert.deepEqual([...hostDevices(profile([{ object: 'x', method: 'cmd' }, 'server', { device: '' }, { device: 7 }]))], [], 'a row without a device name registers nothing');
});
