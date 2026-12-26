import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import electron from 'electron';

const target = process.argv[2] ? path.resolve(process.argv[2]) : electron;
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'xunke-desktop-smoke-'));
const reportPath = path.join(profile, 'desktop-smoke.json');
const args = [...(process.argv[2] ? [] : ['.']), '--smoke-test', `--user-data-dir=${profile}`, `--smoke-output=${reportPath}`];
const child = spawn(target, args, {cwd: process.cwd(), windowsHide: true, stdio: 'inherit'});
const timer = setTimeout(() => child.kill(), 90000);
const code = await new Promise((resolve, reject) => {child.on('error', reject);child.on('exit', resolve);});
clearTimeout(timer);
const report = await fs.readFile(reportPath, 'utf8').then(JSON.parse).catch(() => null);
console.log(JSON.stringify({executable:target, profile, exitCode:code, report}, null, 2));
if (code !== 0 || !report?.ok) process.exitCode = 1;
