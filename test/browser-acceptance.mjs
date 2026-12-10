import assert from 'node:assert/strict'
import {once} from 'node:events'
import {chromium} from 'playwright'
import {createServer} from '../src/server.mjs'

const server = createServer({mode:'synthetic',local:true,origin:'http://127.0.0.1',
  clock:()=>new Date('2026-12-10T18:00:00Z')})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const port = server.address().port
const origin = 'http://127.0.0.1:' + port
// The browser supplies the port in Origin. Bind the independent fixture to that exact origin.
await new Promise(resolve => server.close(resolve))
const fixture = createServer({mode:'synthetic',local:true,origin,clock:()=>new Date('2026-12-10T18:00:00Z')})
fixture.listen(port,'127.0.0.1')
await once(fixture,'listening')

let browser
try {
  browser = await chromium.launch()
  const owner = await browser.newPage({viewport:{width:390,height:844},hasTouch:true})
  await owner.goto(origin+'/?view=annual-scheduling')
  await owner.getByLabel('Demo role').selectOption('demo-owner')
  await owner.getByRole('button',{name:'Open synthetic workspace'}).click()
  await owner.getByRole('heading',{name:'Northstar · Crew A · 2026'}).waitFor()
  await owner.getByText(/^Rotation follow-up/).click()
  await owner.getByRole('button',{name:'Harbor Light · Crew A'}).click()
  await owner.getByRole('heading',{name:'Harbor Light · Crew A · 2026'}).waitFor()
  await owner.getByText('Prepare a request for rotation dates').click()
  const request = owner.locator('details').filter({hasText:'Prepare a request for rotation dates'})
  await request.getByLabel('Contact name').fill('Fixture captain')
  await request.getByRole('button',{name:'Save'}).click()
  assert.match(await owner.getByLabel('Request text to share').inputValue(),/2026 Crew A rotation dates for Harbor Light/)
  await owner.getByRole('button',{name:'Record request sent'}).click()
  await owner.getByText('Fixture captain · Awaiting reply').waitFor()
  assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  const instructor = await browser.newContext({viewport:{width:390,height:844},hasTouch:true})
  const phone = await instructor.newPage()
  await phone.goto(origin)
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await phone.getByRole('button',{name:'Open synthetic workspace'}).click()
  await phone.getByRole('button',{name:/Northstar.*Assigned/}).click()
  await phone.getByRole('button',{name:'Start training'}).click()
  await phone.getByRole('button',{name:'Download job for offline practice'}).click()
  await phone.getByText(/Synthetic job downloaded/).waitFor()
  await phone.reload()
  await phone.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
  await instructor.setOffline(true)
  await phone.reload()
  await phone.getByText('Synthetic offline practice pack').waitFor()
  await phone.getByText('Record offline attendance').click()
  await phone.getByLabel('Session date').fill('2026-12-10')
  await phone.getByLabel('Attendance count').fill('8')
  await phone.getByRole('button',{name:'Save',exact:true}).click()
  await phone.getByText('Attendance saved on this device.').waitFor()
  await instructor.setOffline(false)
  await phone.getByText('Attendance synchronized.').waitFor()
  const recorded = await (await instructor.request.get(origin+'/api/v1/jobs/job-101/details')).json()
  assert.deepEqual(recorded.attendance.map(row=>row.attendees),[8])
  console.log('Mobile-width owner scheduling, request status and offline attendance synchronization passed.')
} finally {
  await browser?.close()
  await new Promise(resolve => fixture.close(resolve))
}
