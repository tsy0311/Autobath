import { defineConfig, loadEnv, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';
import { browserSupabaseKey } from './publicConfig.mjs';

// Preserve the existing source paths and CRA-style JSX .js files.
// Only these two intentionally public config keys may reach the browser;
// never define or serialize process.env wholesale.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'REACT_APP_');
  return {
    plugins: [
      {
        name: 'autobath-jsx',
        enforce: 'pre',
        async transform(code, id) {
          if (!/\/src\/.*\.js$/.test(id)) return;
          return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
        },
      },
      react(),
    ],
    optimizeDeps: { esbuildOptions: { loader: { '.js': 'jsx' } } },
    define: {
      'process.env.REACT_APP_SUPABASE_URL': JSON.stringify(env.REACT_APP_SUPABASE_URL ?? ''),
      'process.env.REACT_APP_SUPABASE_KEY': JSON.stringify(browserSupabaseKey(env.REACT_APP_SUPABASE_KEY)),
      'process.env.PUBLIC_URL': JSON.stringify(''),
    },
    build: { outDir: 'build', assetsDir: 'static', sourcemap: false },
  };
});
