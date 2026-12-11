import { ConfigError, loadConfig } from './config';

/** In production a bad configuration stops the process with a readable list of what is wrong; in development it just logs it. */
export async function checkConfigOrExit(): Promise<void> {
  try {
    loadConfig();
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    console.error(`\n${e.message}\n`);
    if (process.env.NODE_ENV === 'production') process.exit(1);
  }
}
