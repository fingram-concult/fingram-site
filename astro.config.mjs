import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://agladkikh.ru',
  base: '/fingram-site',
  trailingSlash: 'ignore',
  build: { assets: 'assets' },
  integrations: [sitemap()],
});
