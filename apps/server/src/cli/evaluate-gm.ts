import { evaluateGm } from '../evaluations.js';
const report = await evaluateGm();
console.log(JSON.stringify(report, null, 2));
if (report.passed !== report.total) process.exitCode = 1;
