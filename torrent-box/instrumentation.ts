// Fail fast: if the configuration is wrong, say so in the log and stop, instead of serving errors.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    await (await import('./lib/startup-check')).checkConfigOrExit();
  }
}
