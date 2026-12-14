// Apps Script has no require() or module: every file in src/ shares one global scope.
// These tests load the files that way, so mistakes that only show up in Google are caught here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const srcDir = path.join(__dirname, '..', 'src');
const files = fs.readdirSync(srcDir).filter((file) => file.endsWith('.js')).sort();
const read = (file) => fs.readFileSync(path.join(srcDir, file), 'utf8');

function loadAll(order) {
  const context = vm.createContext({}); // nothing predefined: no require, no module
  for (const file of order) vm.runInContext(read(file), context, { filename: file });
  return context;
}

test('src contains every file the plan names', () => {
  for (const file of ['text.js', 'settings.js', 'emails.js', 'sheet.js', 'status.js', 'log.js', 'http.js', 'deepseek.js', 'jev.js', 'pipeline.js', 'main.js']) {
    assert.ok(files.includes(file), `${file} is missing`);
  }
});

test('the files load in any order with no require or module, and share their functions', () => {
  for (const order of [files, [...files].reverse()]) {
    const context = loadAll(order);
    for (const name of ['setup', 'run', 'processEmail', 'runBatch', 'makeJev', 'makeDeepSeek', 'readSettings', 'parseMessage', 'buildRow', 'buildLogRow', 'chooseRow']) {
      assert.equal(vm.runInContext(`typeof ${name}`, context), 'function', `${name} (order ${order[0]} first)`);
    }
    // A call that crosses files: sheet.js uses normalizeName from text.js.
    const kind = vm.runInContext("findDuplicate([{ row: 2, company: 'UBS', title: 'X' }], 'ubs', 'x').kind", context);
    assert.equal(kind, 'exact');
  }
});

test('no two files declare a top-level function with the same name', () => {
  const owners = {};
  for (const file of files) {
    for (const match of read(file).matchAll(/^function\s+(\w+)/gm)) {
      assert.ok(!owners[match[1]], `${match[1]} is declared in both ${owners[match[1]]} and ${file}`);
      owners[match[1]] = file;
    }
  }
});

test('top level code uses only function and var, never const, let or class', () => {
  for (const file of files) {
    assert.doesNotMatch(read(file), /^(const|let|class)\s/m, file);
  }
});
