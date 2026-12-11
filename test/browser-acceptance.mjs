import assert from 'node:assert/strict'
import {once} from 'node:events'
import {execFileSync} from 'node:child_process'
import {mkdir,readFile} from 'node:fs/promises'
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
  browser = await chromium.launch({executablePath:process.env.ERT_TEST_CHROMIUM})
  const evidence = process.env.ERT_VISUAL_EVIDENCE
  if (evidence) await mkdir(evidence,{recursive:true})
  const capture = async (page,name) => {
    if (evidence) await page.screenshot({path:evidence+'/'+name+'.png',fullPage:true})
  }
  const geometry = async page => {
    const problems = await page.evaluate(() => {
      const problems = []
      if (document.documentElement.scrollWidth > innerWidth) problems.push('horizontal page overflow')
      for (const group of document.querySelectorAll('.actions,.toolbar,.crew-cell')) {
        if (!group.getClientRects().length) continue
        const rect = group.getBoundingClientRect()
        for (const child of group.children) {
          if (!child.getClientRects().length) continue
          const bounds = child.getBoundingClientRect()
          if (bounds.right > rect.right+1 || bounds.left < rect.left-1) problems.push('control outside group')
          if (child.matches('button') && bounds.height < 42) problems.push('small touch control')
        }
      }
      return problems
    })
    assert.deepEqual(problems,[])
  }
  const signIn = await browser.newPage({viewport:{width:1280,height:900}})
  await signIn.route('**/api/v1/config',route=>route.fulfill({json:{mode:'sharepoint_readonly',planningYear:2027}}))
  await signIn.goto(origin)
  const signInButton = signIn.getByRole('link',{name:'Continue with Microsoft'})
  await signInButton.waitFor()
  const signInHeading = await signIn.getByRole('heading',{name:'Instructor sign-in'}).boundingBox()
  const microsoft = await signInButton.boundingBox()
  const login = await signIn.locator('#login').boundingBox()
  assert.ok(microsoft.y - (signInHeading.y+signInHeading.height) >= 12)
  assert.ok(login.width < 400 && login.height < 230)
  await signIn.keyboard.press('Tab')
  await signInButton.focus()
  assert.notEqual(await signInButton.evaluate(x=>getComputedStyle(x).outlineStyle),'none')
  if (evidence) {
    const before = await browser.newPage({viewport:{width:1280,height:900}})
    const baseline = process.env.ERT_VISUAL_BASELINE ?? '1d7514d9f61bc04ad95b2a284f005a5559bbb576'
    const read = file => execFileSync('git',['show',baseline+':public/'+file],{encoding:'utf8'})
    await before.setContent(read('index.html').replace(/<script[^>]*>[\s\S]*?<\/script>/g,'')
      .replace('</head>','<style>'+read('styles.css')+'</style></head>')
      .replace('id="login" class="panel" hidden','id="login" class="panel"')
      .replace('href="/auth/microsoft" hidden','href="/auth/microsoft"'))
    await capture(before,'00-before-desktop-sign-in')
    await before.close()
  }
  await capture(signIn,'01-sign-in-desktop')
  await signIn.setViewportSize({width:390,height:844})
  await geometry(signIn)
  await capture(signIn,'01b-sign-in-mobile')

  const owner = await browser.newPage({viewport:{width:390,height:844},hasTouch:true})
  await owner.goto(origin)
  await owner.getByLabel('Demo role').selectOption('demo-owner')
  await owner.getByRole('button',{name:'Open synthetic workspace'}).click()
  await owner.getByRole('heading',{name:'Vessel Jobs',exact:true}).waitFor()
  await owner.getByLabel('Find a Vessel').fill('Northstar')
  const add = crew => owner.getByRole('button',{name:'Add Dates for Northstar Crew '+crew,exact:true})
  const detail = owner.locator('#detail')
  await add('A').click()
  await detail.getByLabel('Start Date').fill('2027-01-10')
  await detail.getByLabel('End Date').fill('2027-01-12')
  // Reproduce the race by delivering A's follow-up response after B has opened.
  const refreshRoute = '**/api/v1/owner/scheduling?year=2027'
  const release = Promise.withResolvers()
  await owner.route(refreshRoute,async route => {
    await release.promise
    await route.continue()
  },{times:1})
  try {
    await Promise.all([
      owner.waitForRequest(refreshRoute,{timeout:10000}),
      detail.getByRole('button',{name:'Save Dates'}).click()
    ])
    await owner.getByRole('button',{name:'Edit Dates for Northstar Crew A'}).waitFor()
    await add('B').click()
    await detail.getByRole('heading',{name:'Crew B · 2027',exact:true}).waitFor()
  } finally {
    release.resolve()
  }
  await owner.getByText('Schedule saved.',{exact:true}).waitFor()
  assert.equal(await detail.getByRole('heading',{name:'Crew B · 2027',exact:true}).count(),1)
  await detail.getByLabel('Start Date').fill('2027-02-08')
  await detail.getByLabel('End Date').fill('2027-02-09')
  await detail.getByRole('button',{name:'Save Dates'}).click()
  await owner.getByRole('button',{name:'Edit Dates for Northstar Crew B'}).waitFor()
  await owner.reload()
  await owner.getByText('2027-02-08 – 2027-02-09',{exact:true}).waitFor()
  await owner.getByRole('button',{name:'Edit Dates for Northstar Crew A'}).click()
  await detail.getByRole('button',{name:'Cancel',exact:true}).click()
  await detail.getByText('Assign instructor',{exact:true}).click()
  await detail.locator('details').filter({hasText:'Assign instructor'}).getByRole('button',{name:'Save',exact:true}).click()
  await detail.locator('details').filter({hasText:'Assign instructor'}).locator('form').waitFor({state:'hidden'})
  await geometry(owner)
  await capture(owner,'02-owner-mobile')
  await owner.setViewportSize({width:1440,height:900})
  await geometry(owner)
  await owner.evaluate(() => { document.body.style.zoom = '1.25' })
  await geometry(owner)
  await capture(owner,'03-owner-desktop-125-percent')
  await owner.getByRole('button',{name:'Equipment',exact:true}).click()
  await owner.locator('#equipment-panel').waitFor()
  await geometry(owner)
  await capture(owner,'03b-equipment-desktop')
  await owner.getByRole('button',{name:'Vessel Jobs',exact:true}).click()
  const asc = owner.locator('.vessel-row').filter({has:owner.getByRole('heading',{name:'Lake Meridian'})})
  await asc.getByText('Crew A',{exact:true}).waitFor()
  assert.equal(await asc.getByText('Crew B',{exact:true}).count(),0)
  await capture(owner,'10-owner-fleet-crew-schedule-desktop')


  const instructor = await browser.newContext({viewport:{width:390,height:844},hasTouch:true})
  const phone = await instructor.newPage()
  await phone.goto(origin)
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await phone.getByRole('button',{name:'Open synthetic workspace'}).click()
  const boat = phone.locator('.vessel-row').filter({has:phone.getByRole('heading',{name:'Northstar'})})
  const view = phone.locator('#job-filter')
  await phone.locator('#workspace').waitFor()
  assert.equal(await view.inputValue(),'available')
  await view.selectOption('season')
  await boat.getByText('Unavailable',{exact:true}).waitFor()
  now = '2027-01-03T18:00:00Z'
  await phone.reload()
  await phone.locator('#workspace').waitFor()
  await view.selectOption('soon')
  await boat.getByText('Coming Soon',{exact:true}).waitFor()
  assert.equal(await boat.getByText('Crew B',{exact:true}).count(),0)
  await geometry(phone)
  await capture(phone,'09-instructor-coming-soon-mobile')
  await view.selectOption('season')
  assert.equal(await boat.getByText('Crew B',{exact:true}).count(),0)
  now = '2027-01-10T18:00:00Z'
  await phone.reload()
  await boat.getByText('Available',{exact:true}).waitFor()
  await boat.getByRole('button',{name:/Crew A/}).click()
  await phone.getByRole('button',{name:'Start training'}).click()
  await phone.getByRole('button',{name:'Mark pending'}).click()
  await boat.getByText('Pending',{exact:true}).first().waitFor()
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
  await phone.getByRole('button',{name:'Save pending offline'}).click()
  await phone.getByText('Pending status awaiting sync',{exact:true}).waitFor()
  await phone.getByText('Save completion offline',{exact:true}).click()
  await phone.getByLabel('Training completion date').fill('2027-01-10')
  await phone.getByLabel('Confirm training is complete').check()
  await phone.getByRole('button',{name:'Save',exact:true}).last().click()
  await phone.getByText('Completion awaiting sync · 2027-01-10',{exact:true}).waitFor()
  await phone.reload()
  await phone.getByText('Completion awaiting sync · 2027-01-10',{exact:true}).waitFor()
  assert.equal(await phone.getByText('Crew B',{exact:true}).count(),0)
  await geometry(phone)
  await capture(phone,'04a-offline-completion-mobile')

  await instructor.setOffline(false)
  await phone.getByText('Training outcome synchronized.').waitFor()
  const jobUrl = origin+'/api/v1/jobs/annual-vessel-1-2027-A/details'
  const recorded = await (await instructor.request.get(jobUrl)).json()
  assert.deepEqual(recorded.attendance.map(row=>row.attendees),[8])
  await boat.getByText('Complete',{exact:true}).waitFor()
  assert.equal((await (await instructor.request.get(jobUrl)).json()).status,'completed')
  await boat.getByRole('button',{name:'Suggest Crew B Dates',exact:true}).click()
  await phone.getByLabel('Start Date').fill('2027-02-10')
  await phone.getByLabel('End Date').fill('2027-02-12')
  await geometry(phone)
  await capture(phone,'04-instructor-proposal-mobile')
  await instructor.setOffline(true)
  await boat.getByText('Crew B',{exact:true}).waitFor({state:'hidden'})
  assert.equal(await phone.getByRole('button',{name:'Submit for Approval'}).count(),0)
  await instructor.setOffline(false)
  await boat.getByRole('button',{name:'Suggest Crew B Dates',exact:true}).click()
  await phone.getByLabel('Start Date').fill('2027-02-10')
  await phone.getByLabel('End Date').fill('2027-02-12')
  await phone.getByRole('button',{name:'Submit for Approval'}).click()
  await phone.getByText('Awaiting owner approval · 2027-02-10 to 2027-02-12').waitFor()
  await owner.getByRole('button',{name:'Schedule & Approvals',exact:true}).click()
  await owner.getByRole('button',{name:'Northstar · 2027-02-10 to 2027-02-12'}).click()
  await geometry(owner)
  await capture(owner,'05-owner-approval-desktop')
  await owner.getByRole('button',{name:'Approve Suggested Dates'}).click()
  await owner.getByText('2027-02-10 to 2027-02-12 · Pending').waitFor()
  await boat.getByRole('button',{name:/Crew A/}).click()
  await phone.getByText('Report equipment issue',{exact:true}).click()
  const intake = phone.locator('details').filter({has:phone.getByText('Report equipment issue',{exact:true})})
  await intake.getByLabel('Equipment barcode if available').fill('000101')
  await intake.getByLabel('Issue',{exact:true}).fill('Fixture monitor alert')
  await intake.getByRole('button',{name:'Save',exact:true}).click()
  await phone.getByText('Fixture monitor alert · Needs Review',{exact:true}).waitFor()
  await owner.setViewportSize({width:390,height:844})
  await owner.evaluate(() => { document.body.style.zoom = '1' })
  await owner.getByRole('button',{name:'Equipment',exact:true}).click()
  await owner.getByText('Northstar · Needs Review',{exact:true}).click()
  await owner.getByText('Training gas monitor · Training storage',{exact:true}).waitFor()
  const recordDecision = owner.getByText('Record Service Decision',{exact:true})
  const saveDecision = owner.locator('details').filter({has:recordDecision}).last().getByRole('button',{name:'Save',exact:true})
  await recordDecision.click()
  await owner.getByLabel('Service note').fill('Fixture service started')
  await geometry(owner)
  await capture(owner,'07-service-report-owner-mobile')
  await saveDecision.click()
  await owner.getByText('Northstar · Service In Progress',{exact:true}).click()
  await recordDecision.click()
  await owner.getByLabel('Service note').fill('Fixture service resolved')
  await saveDecision.click()
  await owner.getByText('Resolved Reports (1)',{exact:true}).click()
  await owner.getByText('Northstar · Resolved',{exact:true}).click()
  await owner.getByText(/Fixture service resolved/).waitFor()
  await phone.reload()
  await boat.getByRole('button',{name:/Crew A/}).click()
  await phone.getByText('Fixture monitor alert · Resolved',{exact:true}).waitFor()
  assert.equal(await phone.getByText(/Fixture service resolved/).count(),0)
  assert.equal(await phone.getByText('Submit expense for review',{exact:true}).count(),0)
  assert.equal(await owner.getByRole('button',{name:'Expenses',exact:true}).count(),0)
  await capture(owner,'08-equipment-after-scope-correction')
  const manager = await browser.newPage({viewport:{width:1440,height:950}})
  const openPreview = async (page,role)=> {
    await page.goto(origin)
    await page.getByLabel('Demo role').selectOption(role)
    await page.getByRole('button',{name:'Open synthetic workspace'}).click()
  }
  await openPreview(manager,'demo-fleet-grn')
  await manager.getByRole('heading',{name:'GRN Fleet',exact:true}).waitFor()
  await manager.getByRole('heading',{name:'Northstar',exact:true}).waitFor()
  const categorySize = await manager.getByRole('heading',{name:'Gas Detection',exact:true})
    .evaluate(element=>parseFloat(getComputedStyle(element).fontSize))
  const itemSize = await manager.getByText('Portable Gas Monitor',{exact:true})
    .evaluate(element=>parseFloat(getComputedStyle(element).fontSize))
  assert.ok(categorySize > itemSize)
  const search = manager.getByLabel('Vessel',{exact:true})
  await search.fill('Harbor')
  await manager.getByRole('button',{name:'Harbor Light',exact:true}).click()
  await manager.getByRole('heading',{name:'Harbor Light',exact:true}).waitFor()
  assert.equal(await manager.getByText('Lake Meridian',{exact:true}).count(),0)
  await geometry(manager)
  await capture(manager,'11-fleet-manager-inventory-desktop')
  await manager.getByRole('button',{name:'Training',exact:true}).click()
  await manager.getByText('2 of 2 crews complete for Harbor Light',{exact:true}).waitFor()
  await capture(manager,'12-fleet-manager-training-desktop')
  await manager.getByRole('button',{name:'Specimen Collectors',exact:true}).click()
  await search.fill('North')
  await manager.getByRole('button',{name:'Northstar',exact:true}).click()
  await manager.getByText('Sample Collector 02 · Unknown · expiration unavailable',{exact:true}).waitFor()
  await manager.setViewportSize({width:390,height:844})
  await geometry(manager)
  await capture(manager,'13-fleet-manager-collectors-mobile')
  const vesselPreview = await browser.newPage({viewport:{width:390,height:844},hasTouch:true})
  await openPreview(vesselPreview,'demo-vessel-northstar')
  await vesselPreview.getByRole('heading',{name:'Northstar',exact:true,level:1}).waitFor()
  const replacements = vesselPreview.getByRole('button',{name:'Request replacement for Portable Gas Monitor on Northstar'})
  await replacements.click()
  await vesselPreview.getByLabel('Replacement Reason',{exact:true}).fill('Sample display fault')
  await vesselPreview.getByRole('button',{name:'Add to Basket',exact:true}).click()
  await vesselPreview.getByText('1 × Portable Gas Monitor',{exact:true}).waitFor()
  await vesselPreview.getByRole('button',{name:'Close Basket',exact:true}).click()
  await vesselPreview.getByText('First Aid Kit Contents · Sample',{exact:true}).click()
  await vesselPreview.getByRole('button',{name:'Add Adhesive Bandages',exact:true}).click()
  await vesselPreview.getByLabel('Quantity',{exact:true}).fill('2')
  await vesselPreview.getByRole('button',{name:'Add to Basket',exact:true}).click()
  await vesselPreview.getByRole('button',{name:'Edit Adhesive Bandages',exact:true}).click()
  await vesselPreview.getByLabel('Quantity',{exact:true}).fill('3')
  await vesselPreview.getByRole('button',{name:'Save Line',exact:true}).click()
  await vesselPreview.getByText('3 × Adhesive Bandages',{exact:true}).waitFor()
  await vesselPreview.getByRole('button',{name:'Close Basket',exact:true}).click()
  await vesselPreview.getByRole('button',{name:'Request an item for Northstar',exact:true}).click()
  await vesselPreview.getByLabel('Item',{exact:true}).fill('Sample Replacement Bag')
  await vesselPreview.getByRole('button',{name:'Add to Basket',exact:true}).click()
  await vesselPreview.getByRole('button',{name:'Remove Sample Replacement Bag',exact:true}).click()
  await vesselPreview.getByRole('button',{name:'Review Request',exact:true}).click()
  await vesselPreview.getByText('Destination: Northstar',{exact:true}).waitFor()
  await geometry(vesselPreview)
  await capture(vesselPreview,'14-vessel-request-mobile')
  let acceptedBeforeDisconnect
  await vesselPreview.route('**/api/v1/portal-preview/requests',async route=>{
    const accepted = await route.fetch()
    assert.equal(accepted.status(),200)
    acceptedBeforeDisconnect = await accepted.json()
    await route.abort('connectionreset')
  },{times:1})
  await vesselPreview.getByRole('button',{name:'Submit Practice Request',exact:true}).click()
  await vesselPreview.getByText('Confirmation pending. Retry the saved request to retrieve its receipt.',{exact:true}).waitFor()
  assert.equal(acceptedBeforeDisconnect.replayed,false)
  await vesselPreview.reload()
  await vesselPreview.getByText('Destination: Northstar',{exact:true}).waitFor()
  assert.equal(await vesselPreview.getByRole('button',{name:'Edit Basket',exact:true}).count(),0)
  await vesselPreview.getByText('3 × Adhesive Bandages',{exact:true}).waitFor()
  await geometry(vesselPreview)
  await capture(vesselPreview,'15-vessel-request-recovery-mobile')
  const [retryResponse] = await Promise.all([
    vesselPreview.waitForResponse(response=>response.url().endsWith('/portal-preview/requests') && response.status() === 200),
    vesselPreview.getByRole('button',{name:'Retry Practice Request',exact:true}).click()
  ])
  const confirmed = await retryResponse.json()
  assert.equal(confirmed.replayed,true)
  assert.equal(confirmed.reference,acceptedBeforeDisconnect.reference)
  const recordedRequest = confirmed.reference + ' · Northstar · 2 lines'
  await vesselPreview.getByText(recordedRequest,{exact:true}).waitFor()
  await vesselPreview.reload()
  await vesselPreview.getByRole('button',{name:'Last Practice Receipt',exact:true}).click()
  await vesselPreview.getByText(recordedRequest,{exact:true}).waitFor()
  assert.equal(await vesselPreview.getByRole('button',{name:'Training',exact:true}).count(),0)
  await vesselPreview.getByRole('button',{name:'Resources',exact:true}).click()
  await vesselPreview.getByText('Vessel guides will appear here after their source and access are verified.').waitFor()
  assert.equal(await vesselPreview.getByText('Harbor Light',{exact:true}).count(),0)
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
        vessels:[{vesselId:'fixture-1',vessel:'Northstar'}],cycles:[],
        publicationReview:{year:2027,vesselCount:1,historyRows:2,counts:{roster_ready:1,awaiting_crew_a:1,missing:0,existing:0,
          protected:0,duplicate:0,fleet_review:0,source_review:0},sourceWarnings:{},
          rows:[{vessel:'Northstar',slots:[{crew:'A',status:'roster_ready'},{crew:'B',status:'awaiting_crew_a'}]}]}}
    }
    assert.equal(route.request().method(),'GET')
    assert.ok(Object.hasOwn(fixtures,path),path)
    await route.fulfill({json:fixtures[path]})
  })
  await planning.goto(origin+'/?view=annual-scheduling')
  await planning.getByRole('heading',{name:'2027 planning draft'}).waitFor()
  await planning.getByText('SharePoint Record Check',{exact:true}).click()
  await planning.getByText('2027 · 1 vessels · 2 earlier rotations retained',{exact:true}).waitFor()
  await planning.getByText('Northstar · Crew A: Roster eligible · Crew B: Awaiting Crew A completion',{exact:true}).waitFor()
  await geometry(planning)
  await capture(planning,'06-read-only-record-check-mobile')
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
