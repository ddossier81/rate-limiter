// A minimal Express app with one rate-limited route.
// Run with: npm run example

import express from 'express'
import { createRateLimiter, rateLimit } from '../src/index.js'

const PORT = 3000

// Five requests at once, refilling at one request every two seconds.
const limiter = createRateLimiter({ algorithm: 'token-bucket', limit: 5, windowMs: 10_000 })

const app = express()

app.get('/', rateLimit({ limiter }), (_req, res) => {
  res.json({ message: 'Hello!', time: new Date().toISOString() })
})

app.listen(PORT, () => {
  console.log(`Listening on http://localhost:${PORT}`)
  console.log('Send eight requests and watch 200 turn into 429:\n')
  console.log(`  for i in $(seq 8); do curl -s -o /dev/null -w "%{http_code} " localhost:${PORT}; done; echo`)
})
