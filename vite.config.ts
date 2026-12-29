import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    // Saved data belongs to one origin, so keep the address fixed and local to this machine.
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: {
      // Serve the app only, not the rest of the repository.
      allow: ['index.html', 'src'],
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.ts'],
  },
});
