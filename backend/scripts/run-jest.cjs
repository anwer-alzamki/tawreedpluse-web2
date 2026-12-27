#!/usr/bin/env node
/**
 * Runs Jest with `--no-experimental-webstorage` on Node ≥ 22. Node 25 enables Web Storage
 * by default and jest-environment-node 29 crashes reading the `localStorage` global
 * ("Cannot initialize local storage without a `--localstorage-file` path").
 */
const { spawnSync } = require('child_process');

const major = Number(process.versions.node.split('.')[0]);
const nodeArgs = major >= 22 ? ['--no-experimental-webstorage'] : [];
const jestBin = require.resolve('jest/bin/jest');
const result = spawnSync(process.execPath, [...nodeArgs, jestBin, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(result.status ?? 1);
