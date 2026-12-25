import { defineConfig, loadEnv } from 'vite';

// The leaderboard's server (see the README). Not set: no leaderboard.
function leaderboard(mode) {
  const url = loadEnv(mode, process.cwd(), 'VITE_').VITE_LEADERBOARD_URL;
  if (!url) return '';
  const { origin, protocol, hostname } = new URL(url);
  if (protocol !== 'https:' && hostname !== 'localhost') throw new Error('VITE_LEADERBOARD_URL must start with https://');
  return origin;
}

/**
 * What the built page may load: its own files, and the leaderboard's server.
 * No scripts written into the page, so text that slips in can't run. MuJoCo's
 * loader needs 'unsafe-eval'. GitHub Pages can't send headers, hence the tag.
 */
const contentPolicy = (mode) => ({
  name: 'content-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: `default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ${leaderboard(mode)}`.trim() + "; base-uri 'none'; form-action 'none'",
    },
  }],
});

export default defineConfig(({ mode }) => ({
  plugins: [contentPolicy(mode)],
  base: './',
  optimizeDeps: { exclude: ['@mujoco/mujoco'] },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 4000,
  },
  server: { port: 5173, strictPort: false },
}));
