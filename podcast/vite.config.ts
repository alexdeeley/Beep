import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The admin app is built into public/admin/ and served by the Worker only after the Access token has been checked.
export default defineConfig({
  root: 'src/admin',
  base: '/admin/',
  plugins: [react()],
  build: { outDir: '../../public/admin', emptyOutDir: true, sourcemap: false, target: 'es2020' },
});
