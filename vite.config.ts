import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {createPrecompressAssetsPlugin} from './server/vitePrecompressPlugin.ts';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), createPrecompressAssetsPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-motion',
                test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-lucide',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 10,
              },
              {
                name: 'shared-core',
                test: /src[\\/](theme|constants|contexts)[\\/]|src[\\/]utils[\\/](textHelpers|codeSyntaxTokenizer|markdownGrammar|prefValidation|safeStorage|wikilinkHelpers|headingFoldHelpers)\.ts$|src[\\/]components[\\/]MotionPrimitives\.tsx$/,
                priority: 5,
              },
            ],
          },
        },
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
