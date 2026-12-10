import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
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
let now = '2026-12-10T18:00:00Z'
const fixture = createServer({mode:'synthetic',local:true,origin,planningYear:2027,clock:()=>new Date(now)})
fixture.listen(port,'127.0.0.1')
await once(fixture,'listening')

let browser
try {
  browser = await chromium.launch()
  const owner = await browser.newPage({viewport:{width:390,height:844},hasTouch:true})
  await owner.goto(origin+'/?view=annual-scheduling')
  await owner.getByLabel('Demo role').selectOption('demo-owner')
  await owner.getByRole('button',{name:'Open synthetic workspace'}).click()
  await owner.getByRole('heading',{name:'Northstar · Crew A · 2027'}).waitFor()
  await owner.getByText(/^Rotation follow-up/).click()
  await owner.getByRole('button',{name:'Harbor Light · Crew A'}).click()
  await owner.getByRole('heading',{name:'Harbor Light · Crew A · 2027'}).waitFor()
  await owner.getByText('Prepare a request for rotation dates').click()
  const request = owner.locator('details').filter({hasText:'Prepare a request for rotation dates'})
  await request.getByLabel('Contact name').fill('Fixture captain')
  await request.getByRole('button',{name:'Save'}).click()
  assert.match(await owner.getByLabel('Request text to share').inputValue(),/2027 Crew A rotation dates for Harbor Light/)
  await owner.getByRole('button',{name:'Record request sent'}).click()
  await owner.getByText('Fixture captain · Awaiting reply').waitFor()
  assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  await owner.getByLabel('Vessel',{exact:true}).selectOption('vessel-1')
  await owner.getByRole('button',{name:'Open cycle'}).click()
  await owner.getByRole('heading',{name:'Northstar · Crew A · 2027'}).waitFor()
  await owner.getByText('Set Crew A dates',{exact:true}).click()
  const setCrew = owner.locator('details').filter({hasText:'Set Crew A dates'})
  await setCrew.getByLabel('Rotation starts').fill('2027-01-10')
  await setCrew.getByLabel('Rotation ends').fill('2027-01-12')
  await setCrew.getByRole('button',{name:'Save'}).click()
  await owner.getByText('2027-01-10 to 2027-01-12 · Pending').waitFor()
  await owner.getByText('Assign instructor',{exact:true}).click()
  await owner.locator('details').filter({hasText:'Assign instructor'}).getByRole('button',{name:'Save'}).click()
  await owner.locator('details').filter({hasText:'Assign instructor'}).locator('form').waitFor({state:'hidden'})

  const instructor = await browser.newContext({viewport:{width:390,height:844},hasTouch:true})
  const phone = await instructor.newPage()
  await phone.goto(origin)
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await phone.getByRole('button',{name:'Open synthetic workspace'}).click()
  const boat = phone.locator('#jobs section').filter({has:phone.getByRole('heading',{name:'Northstar'})})
  await boat.getByText('Unavailable',{exact:true}).waitFor()
  await boat.getByRole('button',{name:'Crew B'}).click()
  await phone.getByText('Suggest Crew B dates for approval').click()
  await phone.getByLabel('Suggested start').fill('2027-02-10')
  await phone.getByLabel('Suggested end').fill('2027-02-12')
  await phone.getByRole('button',{name:'Save',exact:true}).click()
  await phone.getByText('Awaiting owner approval · 2027-02-10 to 2027-02-12').waitFor()
  await owner.reload()
  await owner.getByRole('button',{name:'Northstar · 2027-02-10 to 2027-02-12'}).click()
  await owner.getByRole('button',{name:'Approve suggested dates'}).click()
  await owner.getByText('2027-02-10 to 2027-02-12 · Pending').waitFor()
  now = '2027-01-10T18:00:00Z'
  await phone.reload()
  await boat.getByText('Available',{exact:true}).waitFor()
  await boat.getByRole('button',{name:/Crew A/}).click()
  await phone.getByRole('button',{name:'Start training'}).click()
  await phone.getByRole('button',{name:'Mark pending'}).click()
  await boat.locator(':scope > p').getByText('Pending',{exact:true}).waitFor()
  await phone.getByRole('button',{name:'Download job for offline practice'}).click()
  await phone.getByText(/Synthetic job downloaded/).waitFor()
  await phone.reload()
  await phone.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
  await instructor.setOffline(true)
  await phone.reload()
  await phone.getByText('Synthetic offline practice pack').waitFor()
  await phone.getByText('Record offline attendance').click()
  await phone.getByLabel('Session date').fill('2027-01-10')
  await phone.getByLabel('Attendance count').fill('8')
  await phone.getByRole('button',{name:'Save',exact:true}).click()
  await phone.getByText('Attendance saved on this device.').waitFor()
  await instructor.setOffline(false)
  await phone.getByText('Attendance synchronized.').waitFor()
  const jobUrl = origin+'/api/v1/jobs/annual-vessel-1-2027-A/details'
  const recorded = await (await instructor.request.get(jobUrl)).json()
  assert.deepEqual(recorded.attendance.map(row=>row.attendees),[8])
  phone.once('dialog',dialog => dialog.accept())
  await boat.getByRole('button',{name:/Crew A/}).click()
  await phone.getByRole('button',{name:'Mark complete'}).click()
  await boat.getByText('Training complete',{exact:true}).waitFor()
  assert.equal((await (await instructor.request.get(jobUrl)).json()).status,'completed')
  const planning = await browser.newPage({viewport:{width:390,height:844},hasTouch:true})
  let profile = 'fixture-owner-a'
  let shared = false
  let serverDraft = null
  await planning.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/owner/scheduling/drafts') {
      assert.equal(shared,true)
      if (route.request().method() === 'POST') {
        const {vesselId,year,version,windows} = route.request().postDataJSON()
        assert.equal(year,2027)
        assert.equal(version,serverDraft?.version ?? 0)
        serverDraft = {vesselId,version:version+1,windows}
        await route.fulfill({json:serverDraft})
      } else await route.fulfill({json:serverDraft ? [serverDraft] : []})
      return
    }
    const fixtures = {
      '/api/v1/config':{mode:'sharepoint_readonly',planningYear:2027},
      '/api/v1/me':{id:'owner',name:'Owner',role:'owner'},
      '/api/v1/jobs':[],
      '/api/v1/scheduling/season':[],
      '/api/v1/owner/scheduling':{year:2027,activeYear:2027,writable:false,planningProfile:profile,sharedDrafts:shared,
        vessels:[{vesselId:'fixture-1',vessel:'Northstar'}],cycles:[]}
    }
    assert.equal(route.request().method(),'GET')
    assert.ok(Object.hasOwn(fixtures,path),path)
    await route.fulfill({json:fixtures[path]})
  })
  await planning.goto(origin+'/?view=annual-scheduling')
  await planning.getByRole('heading',{name:'2027 planning draft'}).waitFor()
  await planning.getByLabel('Crew A start').fill('2027-03-01')
  await planning.getByRole('button',{name:'Save draft'}).click()
  await planning.getByText('Enter both Crew A dates', {exact:false}).waitFor()
  await planning.getByLabel('Crew A end').fill('2027-03-05')
  await planning.getByLabel('Crew B start').fill('2027-04-01')
  await planning.getByLabel('Crew B end').fill('2027-04-05')
  await planning.getByRole('button',{name:'Save draft'}).click()
  await planning.getByText('Draft saved on this device.',{exact:true}).waitFor()
  assert.ok(await planning.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await planning.reload()
  assert.equal(await planning.getByLabel('Crew B end').inputValue(),'2027-04-05')
  const [download] = await Promise.all([
    planning.waitForEvent('download'),
    planning.getByRole('button',{name:'Download draft plan CSV'}).click()
  ])
  assert.equal(download.suggestedFilename(),'ERT-2027-rotation-drafts.csv')
  assert.match(await readFile(await download.path(),'utf8'), /"Northstar","fixture-1","2027","B","2027-04-01","2027-04-05","Draft"/)
  profile = 'fixture-owner-b'
  await planning.reload()
  assert.equal(await planning.getByLabel('Crew B end').inputValue(),'')
  profile = 'fixture-owner-a'
  await planning.reload()
  assert.equal(await planning.getByLabel('Crew A end').inputValue(),'2027-03-05')
  shared = true
  await planning.reload()
  assert.equal(await planning.getByLabel('Crew A start').inputValue(),'')
  await planning.getByRole('button',{name:'Copy this device draft into the form'}).click()
  assert.equal(await planning.getByLabel('Crew A start').inputValue(),'2027-03-01')
  assert.equal(serverDraft,null)
  await planning.getByRole('button',{name:'Save draft'}).click()
  await planning.getByText('Draft saved in shared staging.',{exact:true}).waitFor()
  await planning.reload()
  assert.equal(await planning.getByLabel('Crew B end').inputValue(),'2027-04-05')
  shared = false
  await planning.reload()
  for (const name of ['Crew A start','Crew A end','Crew B start','Crew B end']) await planning.getByLabel(name).fill('')
  await planning.getByRole('button',{name:'Save draft'}).click()
  await planning.getByText('Draft cleared on this device.',{exact:true}).waitFor()
  await planning.reload()
  assert.equal(await planning.getByLabel('Crew A end').inputValue(),'')
  console.log('Signed-owner projection fixture passed local draft save, validation, reload, account isolation, CSV export and clearing.')

  console.log('Mobile-width 2027 date entry, availability, Crew B approval, pending/completion and offline sync passed.')
} finally {
  await browser?.close()
  await new Promise(resolve => fixture.close(resolve))
}
