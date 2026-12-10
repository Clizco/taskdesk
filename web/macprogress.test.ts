import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastLines, sudoAsked, sudoWrong, usesSudo } from './macprogress.ts';

test('a command that calls sudo gets the password field', () => {
  assert.ok(usesSudo('sudo launchctl bootstrap system /Library/LaunchDaemons/x.plist'));
  assert.ok(usesSudo('cd /tmp && sudo make install'));
  assert.ok(usesSudo('echo hi | sudo tee /etc/hosts'));
  assert.ok(usesSudo('x=$(sudo cat /etc/shadow)'));
  assert.ok(usesSudo('brew update; sudo softwareupdate -ia'));
  assert.ok(!usesSudo('echo pseudo sudoers'));
  assert.ok(!usesSudo('cat /etc/sudoers.d/x'));
  assert.ok(!usesSudo('brew install visudo-helper'));
});

test('sudo asking for a password and a wrong password are told apart', () => {
  assert.ok(sudoAsked('sudo: a terminal is required to read the password; either use the -S option to read from standard input or configure an askpass helper\nsudo: a password is required'));
  assert.ok(!sudoAsked('all fine'));
  assert.ok(sudoWrong('Sorry, try again.\nsudo: 3 incorrect password attempts'));
  assert.ok(!sudoWrong('sudo: a password is required'));
});

test('the card shows the last lines, without colour codes and empty lines at the end', () => {
  assert.equal(lastLines('a\nb\nc\n\n', 2), 'b\nc');
  assert.equal(lastLines('\x1b[32mok\x1b[0m\r\n'), 'ok');
  assert.equal(lastLines(''), '');
});
