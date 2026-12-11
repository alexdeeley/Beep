// Prints an argon2id hash for APP_PASSWORD_HASH:  npm run hash-password
// Reads the password from a hidden prompt (or from stdin when piped). The value is printed in single quotes,
// because Docker Compose would otherwise treat the "$" characters in the hash as variables.
import { hash } from '@node-rs/argon2';

async function readHidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
  }
  process.stderr.write(prompt);
  return new Promise((resolve) => {
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n' || c === '\u0004') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stderr.write('\n');
          return resolve(value);
        }
        if (c === '\u0003') { process.stderr.write('\n'); process.exit(130); }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else value += c;
      }
    };
    process.stdin.on('data', onData);
  });
}

const pw = await readHidden('Choose a password for Torrent Box: ');
if (pw.length < 10) { console.error('Use at least 10 characters (a few random words is ideal).'); process.exit(1); }
if (process.stdin.isTTY) {
  const again = await readHidden('Type it again: ');
  if (again !== pw) { console.error('Those did not match.'); process.exit(1); }
}
console.log(`APP_PASSWORD_HASH='${await hash(pw)}'`);
