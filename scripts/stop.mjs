import { control } from './control.mjs';
try {
  console.log(
    (await control('stop')) ?? 'No managed instance found. Legacy PID files are ignored.',
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
