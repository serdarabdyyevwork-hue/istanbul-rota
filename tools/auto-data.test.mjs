// Self-check for the safety gate in tools/auto-data.mjs:  node tools/auto-data.test.mjs tools/auto-data.mjs
import assert from 'node:assert';
import { pathToFileURL } from 'node:url';
const { gate } = await import(pathToFileURL(process.argv[2]).href);
const old = { busDate: 'x', stops: Array(100).fill(0), lines: Array(50).fill(0) };
assert.deepEqual(gate(old, { ...old, lines: Array(52).fill(0) }, 1000, 1020), []);            // small change passes
assert.equal(gate(old, { ...old, lines: Array(10).fill(0) }, 1000, 1000).length, 1);           // lines dropped
assert.equal(gate(old, { busDate: 'x', lines: old.lines }, 1000, 1000).length, 1);            // stops missing
assert.equal(gate(old, old, 1000, 500).length, 1);                                             // half-size file
assert.deepEqual(gate(Array(100).fill([1, 2]), Array(98).fill([1]), 1000, 990), []);         // top-level list, element sizes ignored
assert.equal(gate(Array(100).fill(0), Array(20).fill(0), 1000, 990).length, 1);                // top-level list shrank
console.log('gate ok');
