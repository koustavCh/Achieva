import { defineConfig } from 'drizzle-kit'
export default defineConfig({ schema: './sites-schema.ts', dialect: 'sqlite', out: '../../drizzle' })
