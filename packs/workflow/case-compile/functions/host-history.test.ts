import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyReference, historyReferences } from './host-history.ts';

test('outside single quotes an exclamation mark is a reference to an earlier command, unless bash leaves it alone', () => {
  assert.equal(historyReference('ss -tn | awk "END{exit !(NR>1000)}" && echo full'), '!(NR>1000)}" && echo full');
  assert.equal(historyReference('echo done!now'), '!now');
  assert.equal(historyReference("echo 'a' \"it's !x\""), '!x"');
  assert.equal(historyReference('cat <<EOF\n!body\nEOF\necho !after'), '!after', 'the text of a here-document is over at its last line');
  for (const line of ["ss -tn | awk 'END{exit !(NR>1000)}'", '! grep -q x f', 'until ! pgrep -f client; do sleep 1; done', '[ "$a" != "$b" ]', 'python3 -c "print(1 if a!=b else 2)"', 'sleep 9 & wait $!', 'echo ${!name}', 'ls [!a]*', 'echo done\\!now',
    'echo "done!"', "printf $'it\\'s !x'", "cat > f.py <<'EOF'\nprint(!x)\nif a:!b\nEOF\nls", 'cat <<-END\n\t!x\n\tEND\nls', 'grep -c x <<< "a"', 'echo a!'])
    assert.equal(historyReference(line), null, line);
});

test('only the lines of the test hosts are looked at, and the message names the text', () => {
  const steps = [{ object: 'dev', method: 'cmd', args: ['show "!x"'] }, { object: 'host', method: 'sh', args: ['awk "!seen[$0]++" f'] }, { object: 'host', method: 'sh', args: ["awk '!seen[$0]++' f"] }, null];
  const found = historyReferences(steps, (object) => object === 'host');
  assert.deepEqual(found.map((one) => one.step), [1]);
  assert.match(found[0]!.message, /does not run this line.*here "!seen\[\$0\]\+\+\\" f"\. Next: put that text in single quotes/);
});
