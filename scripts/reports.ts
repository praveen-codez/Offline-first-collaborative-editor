// Lists the reports about public pages, or takes one page down.
//   ADMIN_KEY=... node scripts/reports.ts https://the.site
//   ADMIN_KEY=... node scripts/reports.ts https://the.site block <page name>
export {} // a module, so that it may wait

const [site, action, page] = process.argv.slice(2)
const key = process.env.ADMIN_KEY
if (!site || !key || (action && (action !== 'block' || !page))) {
  console.error('Usage: ADMIN_KEY=... node scripts/reports.ts <site> [block <page name>]')
  process.exit(1)
}
const address = new URL(action ? `/p/admin/block?page=${encodeURIComponent(page!)}` : '/p/admin/reports', site)
const answer = await fetch(address, { method: action ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}` } })
console.log(answer.status, await answer.text())
