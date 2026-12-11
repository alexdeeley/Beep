// Prints fresh random values for .env:  npm run gen-secrets
import { randomBytes } from 'node:crypto';

const b64 = () => randomBytes(32).toString('base64');
console.log(`SESSION_SECRET=${b64()}`);
console.log(`LINK_SECRET=${b64()}`);
console.log(`QBIT_PASSWORD=${randomBytes(24).toString('base64url')}`);
