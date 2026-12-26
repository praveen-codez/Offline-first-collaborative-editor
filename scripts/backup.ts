// A fallback for the finale: the same site and server on this laptop, with no internet needed.
// Usage: npm run backup            several people in windows on this laptop
//        npm run backup -- phones  also lets phones on the same Wi-Fi join, with a browser warning
// It uses the last build, so run `npm run build` beforehand.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'

const PORT = 8790
const phones = process.argv.includes('phones')
if (!existsSync('dist/index.html') || !existsSync('node_modules/wrangler')) {
  console.error('Not ready. While you have internet, run: npm install, then npm run build')
  process.exit(1)
}
// Browsers only allow offline storage and owner keys on https or localhost, so phones need https.
const site = `${phones ? 'https' : 'http'}://localhost:${PORT}/`
const args = ['node_modules/wrangler/bin/wrangler.js', 'dev', '--local', '--port', String(PORT), '--show-interactive-dev-session=false']
if (phones) args.push('--ip', '0.0.0.0', '--local-protocol', 'https')
const server = spawn(process.execPath, args, { env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' }, stdio: ['ignore', 'ignore', 'inherit'] })
server.on('exit', (code) => process.exit(code ?? 0))
process.on('SIGINT', () => server.kill())

// Only asks this laptop, whose certificate is home-made in phone mode, so any answer or certificate error will do.
const isUp = () => fetch(site).then(() => true, (error: Error) => /certificate|self.signed/i.test(String(error.cause)))
for (let i = 0; !(await isUp()); i++) {
  if (i === 60) {
    console.error('The server did not start.')
    server.kill()
    process.exit(1)
  }
  await new Promise((r) => setTimeout(r, 500))
}
console.log(`\nReady. Demo with ten people: ${site}demo\n`)
console.log(`1. Open ${site}?device=1 and make a new document.`)
console.log('2. Copy the part of its address from # onwards.')
console.log(`3. For each other person, open ${site}?device=2 (then 3, 4...) with that part added at the end.`)
if (phones) {
  const addresses = Object.values(networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && !a.internal)
  console.log('\nPhones on the same Wi-Fi: accept the browser warning, then open one of these with the same # part.')
  for (const address of addresses) console.log(`   https://${address!.address}:${PORT}/`)
  console.log('A phone cannot reopen the page offline in this mode, as the certificate is home-made.')
  console.log('"TLS handshake failed" below is normal: it means a browser has not accepted the warning yet.')
}
console.log('\nPress Ctrl+C to stop.')
