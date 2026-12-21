import { execFileSync } from 'node:child_process'
import { settings } from '../src/config.js'
settings()
execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy'], { stdio: 'inherit' })
