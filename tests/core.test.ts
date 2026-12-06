import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawnSync } from 'node:child_process'
import {
  DEFAULT_LLM_PROVIDER_WHITELIST,
  InternetGuardProxy,
  matchesDomainPattern
} from '../src/main/internetGuard.ts'
import {
  applyCardReview,
  createCard,
  exportCardsToAnkiText,
  mergeImportedCards,
  parseAnkiTextImport,
  twoWaySyncWithAnkiConnect
} from '../src/main/ankiEngine.ts'
import { LernappStore, DEFAULT_LEARNING_SPACE_ID, DEFAULT_PROJECTS_SPACE_ID } from '../src/main/store.ts'
import { computeNextTriggerAt, getDueReminders } from '../src/main/reminders.ts'
import { checkSandboxAccess, isPathInsideRoots } from '../src/main/sandbox.ts'
import {
  buildSafeSearchUrl,
  isDangerousExecutable,
  isDangerousFileExtension,
  launchBrowserSearch,
  launchFileInWhitelistedApp,
  launchWhitelistedApp
} from '../src/main/appLauncher.ts'
import { parseIcsEvents } from '../src/main/calendar.ts'
import { buildDailyBriefing, searchContentInSandbox } from '../src/main/localSearch.ts'
import {
  extractAnkiCardsFromText,
  getAssistantHistory,
  processSmartVoiceCommand,
  resetVoiceMemory
} from '../src/main/voiceBrain.ts'
import { parseVoiceCommand } from '../src/renderer/src/utils/voiceCommands.ts'
import { mapLocalPathToRemote, T3Manager } from '../src/main/t3Manager.ts'
import type { InternetPolicy } from '../src/shared/types.ts'

function makePolicy(overrides: Partial<InternetPolicy> = {}): InternetPolicy {
  return {
    mode: 'block_internet_allow_llm',
    askForPermission: false,
    permissionTimeoutSeconds: 15,
    temporaryAllowUntil: null,
    llmProviderWhitelist: [...DEFAULT_LLM_PROVIDER_WHITELIST],
    userAllowedDomains: [],
    userBlockedDomains: [],
    ...overrides
  }
}

test('InternetGuard domain pattern matching', () => {
  assert.equal(matchesDomainPattern('api.anthropic.com', 'api.anthropic.com'), true)
  assert.equal(matchesDomainPattern('sub.example.com', '*.example.com'), true)
  assert.equal(matchesDomainPattern('example.com', '*.example.com'), true)
  assert.equal(matchesDomainPattern('notexample.com', '*.example.com'), false)
})

test('InternetGuard static policy evaluation across modes', () => {
  const guard = new InternetGuardProxy(0, makePolicy())

  // Localhost always allowed
  assert.equal(guard.evaluateStaticDecision('127.0.0.1')?.allowed, true)
  assert.equal(guard.evaluateStaticDecision('localhost')?.allowed, true)

  // LLM API allowed in block_internet_allow_llm
  assert.equal(guard.evaluateStaticDecision('api.anthropic.com')?.allowed, true)
  assert.equal(guard.evaluateStaticDecision('generativelanguage.googleapis.com')?.allowed, true)

  // Arbitrary website not statically allowed -> null (triggers block or prompt)
  assert.equal(guard.evaluateStaticDecision('de.wikipedia.org'), null)

  // Strict offline blocks even LLM APIs
  guard.updatePolicy(makePolicy({ mode: 'strict_offline' }))
  assert.equal(guard.evaluateStaticDecision('api.anthropic.com'), null)
  assert.equal(guard.evaluateStaticDecision('localhost')?.allowed, true)

  // Temporary allow unblocks external domains until expiry
  guard.updatePolicy(
    makePolicy({
      mode: 'block_internet_allow_llm',
      temporaryAllowUntil: new Date(Date.now() + 60000).toISOString()
    })
  )
  assert.equal(guard.evaluateStaticDecision('de.wikipedia.org')?.allowed, true)

  // Explicit user blocklist wins even over allow_all
  guard.updatePolicy(
    makePolicy({
      mode: 'allow_all',
      userBlockedDomains: ['blocked.test']
    })
  )
  assert.equal(guard.evaluateStaticDecision('blocked.test')?.allowed, false)
  assert.equal(guard.evaluateStaticDecision('anything-else.test')?.allowed, true)
})

test('InternetGuard live HTTP proxy returns 403 when blocked and allows on HITL approval', async () => {
  const guardPort = 14333
  const guard = new InternetGuardProxy(
    guardPort,
    makePolicy({ mode: 'block_internet_allow_llm', askForPermission: false })
  )
  await guard.start()

  try {
    // 1. Blocked immediately when askForPermission=false
    const blockedStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: guardPort,
          method: 'GET',
          path: 'http://blocked-example.invalid/test',
          headers: { host: 'blocked-example.invalid' }
        },
        (res) => {
          res.resume()
          resolve(res.statusCode || 0)
        }
      )
      req.on('error', reject)
      req.end()
    })
    assert.equal(blockedStatus, 403)

    // 2. Human-in-the-loop approval flow pauses and resolves on block
    guard.updatePolicy(makePolicy({ mode: 'block_internet_allow_llm', askForPermission: true }))
    const approvalPromise = new Promise<string>((resolve) => {
      guard.once('approval_request', (req) => {
        guard.resolveApproval(req.id, 'block')
        resolve(req.host)
      })
    })
    const hitlStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: guardPort,
          method: 'GET',
          path: 'http://ask-me.invalid/hello',
          headers: { host: 'ask-me.invalid' }
        },
        (res) => {
          res.resume()
          resolve(res.statusCode || 0)
        }
      )
      req.on('error', reject)
      req.end()
    })
    const askedHost = await approvalPromise
    assert.equal(askedHost, 'ask-me.invalid')
    assert.equal(hitlStatus, 403)
  } finally {
    await guard.stop()
  }
})

test('Anki parser, deduplication, export, and SM-2 review scheduling', () => {
  const sample = [
    '#separator:tab',
    '#html:true',
    '#notetype:Basic',
    '#deck:Betriebssysteme::Scheduling',
    '#tags:bs scheduling',
    '',
    'Was ist Round Robin?\tZeitscheiben-Verfahren mit Quantum \\(q\\).<br><small>Folie 5</small>',
    'Was ist ein Deadlock?\tZyklische Wartebedingung auf Betriebsmittel.'
  ].join('\n')

  const parsed = parseAnkiTextImport(sample)
  assert.equal(parsed.deck, 'Betriebssysteme::Scheduling')
  assert.equal(parsed.cards.length, 2)
  assert.deepEqual(parsed.tags, ['bs', 'scheduling'])

  const first = mergeImportedCards([], parsed.cards, 'mod-1', 'test.txt')
  assert.equal(first.added.length, 2)
  assert.equal(first.skipped, 0)

  // Re-importing must skip duplicates
  const second = mergeImportedCards(first.added, parsed.cards, 'mod-1', 'test.txt')
  assert.equal(second.added.length, 0)
  assert.equal(second.skipped, 2)

  // Export preserves standard Anki headers and rows
  const exported = exportCardsToAnkiText(first.added)
  assert.ok(exported.includes('#separator:tab'))
  assert.ok(exported.includes('#deck:Betriebssysteme::Scheduling'))
  assert.ok(exported.includes('Was ist Round Robin?\t'))

  // Scheduling progression
  const c0 = createCard({ deck: 'Test', front: 'Q', back: 'A' })
  const cGood1 = applyCardReview(c0, 3, 1_700_000_000_000)
  assert.equal(cGood1.intervalDays, 1)
  assert.equal(cGood1.reps, 1)

  const cGood2 = applyCardReview(cGood1, 3, 1_700_000_000_000)
  assert.equal(cGood2.intervalDays, 4)
  assert.equal(cGood2.reps, 2)

  const cAgain = applyCardReview(cGood2, 1, 1_700_000_000_000)
  assert.equal(cAgain.reps, 0)
  assert.equal(cAgain.lapses, 1)
  assert.equal(cAgain.state, 'relearning')
})

test('LernappStore starts with zero pre-populated modules and persists CRUD', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-store-test-'))
  try {
    const store = new LernappStore(tmp)
    assert.equal(store.getModules().length, 0, 'Must NOT pre-populate modules from reference image')

    const mod = store.createModule({
      name: 'Mein Fach',
      folderPath: tmp,
      color: '#38bdf8'
    })
    assert.equal(store.getModules().length, 1)

    const task = store.createTask({ moduleId: mod.id, title: 'Blatt 1 lösen', estimatedMinutes: 45 })
    assert.equal(store.getTasks().length, 1)
    assert.equal(task.completed, false)

    // Reload from disk
    const store2 = new LernappStore(tmp)
    assert.equal(store2.getModules().length, 1)
    assert.equal(store2.getModules()[0].name, 'Mein Fach')
    assert.equal(store2.getModules()[0].spaceId, DEFAULT_LEARNING_SPACE_ID)
    assert.equal(store2.getSpaces().length, 2)
    assert.equal(store2.getTasks().length, 1)

    // Create custom space + project inside Projekte space
    const projMod = store2.createModule({
      spaceId: DEFAULT_PROJECTS_SPACE_ID,
      name: 'Klangraum',
      folderPath: tmp
    })
    assert.equal(projMod.spaceId, DEFAULT_PROJECTS_SPACE_ID)

    const customSpace = store2.createSpace({ name: 'Homeserver', kind: 'custom' })
    assert.equal(store2.getSpaces().length, 3)
    store2.deleteSpace(customSpace.id)
    assert.equal(store2.getSpaces().length, 2)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('Voice command parser routes spaces, modules, tasks, internet, Anki, and prompts', () => {
  const spaces = [
    {
      id: 'space-learning',
      name: 'Lernapp',
      description: '',
      kind: 'learning' as const,
      icon: 'book' as const,
      color: '#38bdf8',
      defaultRootPath: 'C:\\Studium',
      features: { anki: true, exams: true, tasks: true, files: true, stats: true },
      createdAt: '',
      updatedAt: ''
    },
    {
      id: 'space-projects',
      name: 'Projekte',
      description: '',
      kind: 'projects' as const,
      icon: 'code' as const,
      color: '#a78bfa',
      defaultRootPath: 'C:\\Projects',
      features: { anki: false, exams: false, tasks: true, files: true, stats: false },
      createdAt: '',
      updatedAt: ''
    }
  ]
  const modules = [
    {
      id: 'm1',
      spaceId: 'space-learning',
      name: 'Embedded Systems',
      color: '#a78bfa',
      folderPath: 'C:\\Studium\\ESI',
      t3ProjectId: 'p1',
      examDate: null,
      notes: '',
      pinned: false,
      createdAt: '',
      updatedAt: ''
    },
    {
      id: 'm2',
      spaceId: 'space-projects',
      name: 'Klangraum',
      color: '#34d399',
      folderPath: 'C:\\Projects\\klangraum',
      t3ProjectId: 'p2',
      examDate: null,
      notes: '',
      pinned: false,
      createdAt: '',
      updatedAt: ''
    }
  ]

  assert.deepEqual(parseVoiceCommand('Wechsle zu Projekte', { spaces, modules }), {
    type: 'switch_space',
    spaceId: 'space-projects',
    spaceName: 'Projekte'
  })
  assert.deepEqual(parseVoiceCommand('Öffne Embedded Systems', { spaces, modules }), {
    type: 'open_module',
    moduleId: 'm1',
    spaceId: 'space-learning',
    moduleName: 'Embedded Systems'
  })
  assert.deepEqual(
    parseVoiceCommand('Neue Aufgabe in Embedded Systems: Übungsblatt 5 abgeben', { spaces, modules }),
    { type: 'create_task', title: 'Übungsblatt 5 abgeben', moduleId: 'm1' }
  )
  assert.deepEqual(parseVoiceCommand('Internet für 15 Minuten erlauben', { spaces, modules }), {
    type: 'set_internet',
    action: 'temp_15m'
  })
  assert.deepEqual(parseVoiceCommand('Gut', { spaces, modules, inAnkiStudy: true }), {
    type: 'anki_voice_action',
    action: 3
  })
  assert.deepEqual(
    parseVoiceCommand('Erkläre mir den Unterschied zwischen Mutex und Semaphor', { spaces, modules }),
    { type: 'prompt_ai', text: 'Erkläre mir den Unterschied zwischen Mutex und Semaphor' }
  )
})

test('LernappStore relocates dataDir and ankiStorageDir cleanly via bootstrap.json', () => {
  const bootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-boot-'))
  const customDataDir = path.join(bootDir, 'nextcloud-data')
  const customAnkiDir = path.join(bootDir, 'nextcloud-anki')
  try {
    const store = new LernappStore(bootDir)
    store.createModule({ name: 'Elektronik', folderPath: bootDir })
    store.setCards([createCard({ deck: 'Elektronik', front: 'U=R*I?', back: 'Ohmsches Gesetz' })])

    store.updateStoragePaths(
      { dataDir: customDataDir, ankiStorageDir: customAnkiDir },
      'copy_existing'
    )
    assert.equal(fs.existsSync(path.join(customDataDir, 'state.json')), true)
    assert.equal(fs.existsSync(path.join(customAnkiDir, 'anki-cards.json')), true)

    // Reload brand-new store from bootDir -> must read custom paths via bootstrap.json
    const reloaded = new LernappStore(bootDir)
    assert.equal(reloaded.getStoragePaths().dataDir, customDataDir)
    assert.equal(reloaded.getStoragePaths().ankiStorageDir, customAnkiDir)
    assert.equal(reloaded.getModules().length, 1)
    assert.equal(reloaded.getCards().length, 1)
    assert.equal(reloaded.getCards()[0].front, 'U=R*I?')
  } finally {
    fs.rmSync(bootDir, { recursive: true, force: true })
  }
})

test('2-way AnkiConnect sync pulls remote Anki cards, pushes local cards, and calls AnkiWeb sync', async () => {
  const addedNotes: Array<{ deckName: string; front: string; back: string }> = []
  let cloudSyncCalls = 0

  const mockServer = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        action: string
        params?: Record<string, unknown>
      }
      let result: unknown = null
      switch (body.action) {
        case 'version':
          result = 6
          break
        case 'getActiveProfile':
          result = 'Calvin'
          break
        case 'deckNames':
          result = ['Betriebssysteme', 'Default']
          break
        case 'sync':
          cloudSyncCalls++
          result = null
          break
        case 'findCards':
          result = [1001]
          break
        case 'cardsInfo':
          result = [
            {
              cardId: 1001,
              note: 5001,
              deckName: 'Betriebssysteme::Speicher',
              interval: 7,
              reps: 3,
              lapses: 0,
              factor: 2500,
              type: 2
            }
          ]
          break
        case 'notesInfo':
          result = [
            {
              noteId: 5001,
              tags: ['ankiweb', 'paging'],
              fields: {
                Front: { value: 'Was ist Paging?', order: 0 },
                Back: { value: 'Speicherverwaltung mit festen Seitengrößen.', order: 1 }
              }
            }
          ]
          break
        case 'createDeck':
          result = 1
          break
        case 'updateNoteFields':
          result = null
          break
        case 'addNote': {
          const note = body.params?.note as {
            deckName: string
            fields: { Front: string; Back: string }
          }
          addedNotes.push({
            deckName: note.deckName,
            front: note.fields.Front,
            back: note.fields.Back
          })
          result = 9001
          break
        }
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ result, error: null }))
    })
  })

  await new Promise<void>((resolve) => mockServer.listen(18765, '127.0.0.1', () => resolve()))
  try {
    const localCard = createCard({
      deck: 'Betriebssysteme',
      moduleId: 'mod-bs',
      front: 'Was ist ein Semaphor?',
      back: 'Synchronisationsprimitiv mit Zähler.'
    })
    const modules = [
      {
        id: 'mod-bs',
        spaceId: 'space-learning',
        name: 'Betriebssysteme',
        color: '#38bdf8',
        folderPath: '',
        t3ProjectId: null,
        examDate: null,
        notes: '',
        pinned: false,
        createdAt: '',
        updatedAt: ''
      }
    ]

    const { cards, result } = await twoWaySyncWithAnkiConnect(
      'http://127.0.0.1:18765',
      [localCard],
      modules,
      { cloudSync: true }
    )
    assert.equal(result.ok, true)
    assert.equal(result.profile, 'Calvin')
    assert.equal(result.pulledAdded, 1)
    assert.equal(result.pushedAdded, 1)
    assert.equal(result.cloudSynced, true)
    assert.equal(cloudSyncCalls, 2)
    assert.equal(cards.length, 2)
    assert.equal(addedNotes.length, 1)
    assert.equal(addedNotes[0].front, 'Was ist ein Semaphor?')
    // Pulled card was auto-matched to Betriebssysteme module!
    const pulledCard = cards.find((c) => c.ankiNoteId === 5001)
    assert.ok(pulledCard)
    assert.equal(pulledCard.moduleId, 'mod-bs')
    // Local card now remembers its newly created Anki noteId!
    const pushedCard = cards.find((c) => c.front === 'Was ist ein Semaphor?')
    assert.equal(pushedCard?.ankiNoteId, 9001)
  } finally {
    await new Promise<void>((resolve) => mockServer.close(() => resolve()))
  }
})

test('Monthly-end reminders compute last day of month and roll over after delivery', () => {
  const febMid = new Date(2026, 1, 10, 12, 0, 0) // Feb 10, 2026 (non-leap year -> Feb 28)
  const triggerIso = computeNextTriggerAt('monthly_end', febMid, { timeOfDay: '09:30' })
  const triggerDate = new Date(triggerIso)
  assert.equal(triggerDate.getFullYear(), 2026)
  assert.equal(triggerDate.getMonth(), 1)
  assert.equal(triggerDate.getDate(), 28)
  assert.equal(triggerDate.getHours(), 9)
  assert.equal(triggerDate.getMinutes(), 30)

  // If already past Feb 28 09:30, next monthly_end must be March 31
  const febLate = new Date(2026, 1, 28, 18, 0, 0)
  const nextIso = computeNextTriggerAt('monthly_end', febLate, { timeOfDay: '09:30' })
  const nextDate = new Date(nextIso)
  assert.equal(nextDate.getMonth(), 2)
  assert.equal(nextDate.getDate(), 31)
})

test('Sandbox enforces allowed root boundaries and sandbox-guard.mjs blocks outside access', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-sandbox-'))
  const allowedDir = path.join(tmpRoot, 'allowed-workspace')
  const siblingPrefixDir = path.join(tmpRoot, 'allowed-workspace-evil')
  fs.mkdirSync(allowedDir, { recursive: true })
  fs.mkdirSync(siblingPrefixDir, { recursive: true })

  try {
    assert.equal(isPathInsideRoots(path.join(allowedDir, 'notes.md'), [allowedDir]), true)
    assert.equal(isPathInsideRoots(path.join(siblingPrefixDir, 'secret.txt'), [allowedDir]), false)
    assert.equal(isPathInsideRoots(path.join(allowedDir, '..', 'outside.txt'), [allowedDir]), false)

    const policyPath = path.join(tmpRoot, 'sandbox-policy.json')
    fs.writeFileSync(
      policyPath,
      JSON.stringify({ enabled: true, blockOutsideAccess: true, allowedRoots: [allowedDir] }),
      'utf8'
    )
    const guardScript = path.resolve(process.cwd(), 'scripts', 'sandbox-guard.mjs')

    // Allowed write inside workspace -> exit 0
    const allowRun = spawnSync(process.execPath, [guardScript, policyPath], {
      input: JSON.stringify({
        tool_name: 'Write',
        tool_input: { file_path: path.join(allowedDir, 'ok.md') },
        cwd: allowedDir
      }),
      encoding: 'utf8'
    })
    assert.equal(allowRun.status, 0)

    // Blocked write outside workspace -> exit 2
    const blockRun = spawnSync(process.execPath, [guardScript, policyPath], {
      input: JSON.stringify({
        tool_name: 'Write',
        tool_input: { file_path: path.join(siblingPrefixDir, 'hack.txt') },
        cwd: allowedDir
      }),
      encoding: 'utf8'
    })
    assert.equal(blockRun.status, 2)
    assert.match(blockRun.stderr, /Sandbox/i)

    const accessCheck = checkSandboxAccess(
      siblingPrefixDir,
      {
        enabled: true,
        allowedRoots: [allowedDir],
        blockOutsideAccess: true,
        autoIncludeSpaceRoots: false,
        installClaudeHook: true
      },
      [allowedDir]
    )
    assert.equal(accessCheck.allowed, false)
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('Smart Voice Brain handles multi-clause navigation, lists, reminders, and automatic "Übrigens" delivery', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-brain-'))
  try {
    const store = new LernappStore(tmpDir)
    // Use deterministic heuristic mode for unit tests (no Ollama server needed in CI)
    store.updateSettings({
      voice: { ...store.getSettings().voice, smartRouterEnabled: true, routerProvider: 'heuristic' }
    })
    const mod = store.createModule({
      spaceId: DEFAULT_LEARNING_SPACE_ID,
      name: 'Embedded Systems',
      folderPath: tmpDir
    })

    // 1. Natural multi-clause space navigation
    const navRes = await processSmartVoiceCommand({
      transcript: 'Gehe raus aus Embedded Systems und gehe in Projekte',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: mod.id, activeView: 'chat' }
    })
    assert.equal(navRes.uiActions[0]?.type, 'switch_space')
    if (navRes.uiActions[0]?.type === 'switch_space') {
      assert.equal(navRes.uiActions[0].spaceId, DEFAULT_PROJECTS_SPACE_ID)
    }

    // 2. Add multiple items to a custom list via voice
    const listRes = await processSmartVoiceCommand({
      transcript: 'Füge Hafermilch und Äpfel zur Einkaufsliste hinzu',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' }
    })
    assert.equal(listRes.mutatedState, true)
    assert.equal(store.getLists().length, 1)
    assert.equal(store.getLists()[0].items.length, 2)

    // 3. Create monthly_end reminder via voice
    const remRes = await processSmartVoiceCommand({
      transcript: 'Erinnere mich jeden Monatsende an die Miete überweisen',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' }
    })
    assert.equal(remRes.mutatedState, true)
    assert.equal(store.getReminders().length, 1)
    assert.equal(store.getReminders()[0].recurrence, 'monthly_end')

    // 4. Simulate that the reminder is now overdue and send an AI prompt -> must auto-append "Übrigens..."!
    const remId = store.getReminders()[0].id
    store.updateReminder(remId, { nextTriggerAt: new Date(Date.now() - 60000).toISOString() })
    assert.equal(getDueReminders(store.getReminders()).length, 1)

    const promptRes = await processSmartVoiceCommand({
      transcript: 'Erkläre mir kurz das Prinzip von DMA',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: mod.id, activeView: 'chat' }
    })
    assert.equal(promptRes.deliveredReminders.length, 1)
    assert.match(promptRes.spokenReply, /Übrigens/i)
    assert.match(promptRes.spokenReply, /Miete überweisen/i)
    const sendAction = promptRes.uiActions.find((a) => a.type === 'send_to_t3')
    assert.ok(sendAction && sendAction.type === 'send_to_t3')
    assert.match(sendAction.prompt, /Übrigens: .*Miete überweisen/)

    // Monthly-end reminder must stay active and automatically rolled forward into the future!
    const updatedRem = store.getReminders()[0]
    assert.equal(updatedRem.active, true)
    assert.ok(Date.parse(updatedRem.nextTriggerAt) > Date.now())
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('App Whitelist blocks shells & disabled apps, allows browser search & sandbox file opening, and escalates knowledge/edits to Cloud', async () => {
  assert.equal(isDangerousExecutable('C:\\Windows\\System32\\powershell.exe'), true)
  assert.equal(isDangerousExecutable('/bin/bash'), true)
  assert.equal(isDangerousExecutable('C:\\Program Files\\Mozilla Firefox\\firefox.exe'), false)
  assert.equal(isDangerousFileExtension('evil.ps1'), true)
  assert.equal(isDangerousFileExtension('Blatt_05.pdf'), false)
  assert.equal(
    buildSafeSearchUrl('Laplace Transformation', 'google'),
    'https://www.google.com/search?q=Laplace%20Transformation'
  )

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-apps-'))
  const allowedDir = path.join(tmpDir, 'studium')
  const outsideDir = path.join(tmpDir, 'secret')
  fs.mkdirSync(allowedDir, { recursive: true })
  fs.mkdirSync(outsideDir, { recursive: true })
  fs.writeFileSync(path.join(allowedDir, 'Blatt_05.pdf'), '%PDF-1.4', 'utf8')
  fs.writeFileSync(path.join(allowedDir, 'danger.bat'), '@echo off', 'utf8')
  fs.writeFileSync(path.join(outsideDir, 'private.pdf'), '%PDF-1.4', 'utf8')

  try {
    const store = new LernappStore(tmpDir)
    store.updateSettings({
      sandbox: {
        enabled: true,
        allowedRoots: [allowedDir],
        blockOutsideAccess: true,
        autoIncludeSpaceRoots: false,
        installClaudeHook: false
      },
      appLauncher: {
        enabled: true,
        searchEngine: 'duckduckgo',
        allowOpenFilesInSandbox: true,
        apps: [
          {
            id: 'app-firefox',
            name: 'Firefox',
            executablePath: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
            aliases: ['firefox', 'browser'],
            category: 'browser',
            enabled: false, // starts disabled!
            isBrowser: true,
            detected: true
          },
          {
            id: 'app-obsidian',
            name: 'Obsidian',
            executablePath: 'C:\\Apps\\Obsidian.exe',
            aliases: ['obsidian'],
            category: 'editor',
            enabled: true,
            isBrowser: false,
            detected: true
          }
        ]
      },
      voice: {
        ...store.getSettings().voice,
        smartRouterEnabled: true,
        routerProvider: 'heuristic',
        autoSubmitCloudEscalation: true,
        preferredCloudModel: 'Claude'
      }
    })

    // 1. Disabled Firefox must be BLOCKED!
    const blockedRes = launchWhitelistedApp(store.getSettings().appLauncher, 'Firefox', true)
    assert.equal(blockedRes.ok, false)
    assert.match(blockedRes.message, /nicht freigegeben/i)

    // 2. Enable Firefox -> browser search & sandbox PDF open succeed!
    const nextApps = store.getSettings().appLauncher.apps.map((a) =>
      a.id === 'app-firefox' ? { ...a, enabled: true } : a
    )
    store.updateSettings({
      appLauncher: { ...store.getSettings().appLauncher, apps: nextApps }
    })

    const searchRes = await processSmartVoiceCommand({
      transcript: 'Öffne Firefox und suche nach Laplace Transformation',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      dryRunAppLaunch: true
    })
    assert.match(searchRes.spokenReply, /Suche in Firefox nach „Laplace Transformation“/)

    const openPdfRes = await processSmartVoiceCommand({
      transcript: 'Öffne bitte Blatt 05 mit Firefox',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      dryRunAppLaunch: true
    })
    assert.match(openPdfRes.spokenReply, /Blatt_05\.pdf mit Firefox/)

    // 3. Executable .bat inside sandbox & private.pdf outside sandbox must both be BLOCKED!
    const batBlocked = launchFileInWhitelistedApp(
      store.getSettings().appLauncher,
      store.getSettings().sandbox,
      [allowedDir],
      { fileQuery: 'danger.bat', appQuery: 'Firefox' },
      true
    )
    assert.equal(batBlocked.ok, false)

    const outsideBlocked = launchFileInWhitelistedApp(
      store.getSettings().appLauncher,
      store.getSettings().sandbox,
      [allowedDir],
      { fileQuery: path.join(outsideDir, 'private.pdf'), appQuery: 'Firefox' },
      true
    )
    assert.equal(outsideBlocked.ok, false)

    const browserCheck = launchBrowserSearch(
      store.getSettings().appLauncher,
      { browserQuery: 'Firefox', searchQuery: 'Rust Ownership' },
      true
    )
    assert.equal(browserCheck.ok, true)

    // 4. Real knowledge / file-editing request escalates 1:1 to Cloud model in T3 Code with autoSubmit=true!
    const cloudPrompt = 'Bearbeite bitte meine Zusammenfassung und erkläre mir den Unterschied zwischen Mutex und Semaphor'
    const escalateRes = await processSmartVoiceCommand({
      transcript: cloudPrompt,
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      dryRunAppLaunch: true
    })
    const sendAct = escalateRes.uiActions.find((a) => a.type === 'send_to_t3')
    assert.ok(sendAct && sendAct.type === 'send_to_t3')
    assert.equal(sendAct.prompt, cloudPrompt)
    assert.equal(sendAct.autoSubmit, true)
    assert.equal(sendAct.preferCloud, true)
    assert.equal(sendAct.preferredCloudModel, 'Claude')
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Short-term voice memory resolves follow-ups ("Ich meinte das PDF", "Öffne das lieber in Obsidian") & smart app-aware file ranking', async () => {
  resetVoiceMemory()
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-ctx-'))
  const bsDir = path.join(tmpDir, 'Betriebssysteme')
  fs.mkdirSync(bsDir, { recursive: true })
  fs.writeFileSync(path.join(bsDir, 'Blatt_07.md'), '# Blatt 7', 'utf8')
  fs.writeFileSync(path.join(bsDir, 'Blatt_07.pdf'), '%PDF-1.4', 'utf8')

  try {
    const store = new LernappStore(tmpDir)
    store.createModule({
      spaceId: DEFAULT_LEARNING_SPACE_ID,
      name: 'Betriebssysteme',
      folderPath: bsDir
    })
    store.updateSettings({
      sandbox: {
        enabled: true,
        allowedRoots: [tmpDir],
        blockOutsideAccess: true,
        autoIncludeSpaceRoots: true,
        installClaudeHook: false
      },
      appLauncher: {
        enabled: true,
        searchEngine: 'google',
        allowOpenFilesInSandbox: true,
        apps: [
          {
            id: 'app-firefox',
            name: 'Firefox',
            executablePath: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
            aliases: ['firefox', 'browser'],
            category: 'browser',
            enabled: true,
            isBrowser: true,
            detected: true
          },
          {
            id: 'app-obsidian',
            name: 'Obsidian',
            executablePath: 'C:\\Apps\\Obsidian.exe',
            aliases: ['obsidian'],
            category: 'editor',
            enabled: true,
            isBrowser: false,
            detected: true
          }
        ]
      },
      voice: {
        ...store.getSettings().voice,
        smartRouterEnabled: true,
        routerProvider: 'heuristic'
      }
    })

    // 1. Smart app-aware ranking: Firefox automatically prefers Blatt_07.pdf over Blatt_07.md (and matches "7" to "07"!)
    const firefoxFirst = await processSmartVoiceCommand({
      transcript: 'Öffne Betriebssysteme Blatt 7 in Firefox',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      dryRunAppLaunch: true
    })
    assert.match(firefoxFirst.spokenReply, /Blatt_07\.pdf mit Firefox/)

    // 2. Opening in Obsidian prefers Blatt_07.md -> then follow-up "Ich meinte das PDF" switches to Blatt_07.pdf!
    const obsidianMd = await processSmartVoiceCommand({
      transcript: 'Öffne Betriebssysteme Blatt 7 in Obsidian',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      dryRunAppLaunch: true
    })
    assert.match(obsidianMd.spokenReply, /Blatt_07\.md mit Obsidian/)

    const followUpPdf = await processSmartVoiceCommand({
      transcript: 'Ich meinte das PDF',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      dryRunAppLaunch: true
    })
    assert.match(followUpPdf.spokenReply, /Blatt_07\.pdf mit Obsidian/)

    // 3. Follow-up app switch: "Öffne das lieber in Firefox" opens that exact PDF in Firefox!
    const followUpApp = await processSmartVoiceCommand({
      transcript: 'Öffne das lieber in Firefox',
      store,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      dryRunAppLaunch: true
    })
    assert.match(followUpApp.spokenReply, /Blatt_07\.pdf mit Firefox/)
  } finally {
    resetVoiceMemory()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Personal OS: device-profile isolates machine settings, iCal parser, sandbox content search, routines, inbox & Gaming/Cloud voice mode', async () => {
  resetVoiceMemory()
  const bootA = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-pc-'))
  const bootB = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-mac-'))
  const sharedNextcloud = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-nc-'))

  try {
    // 1. Device-profile isolation: PC and MacBook share the SAME Nextcloud dataDir without overwriting deviceRole/gamingMode!
    const pcStore = new LernappStore(bootA)
    pcStore.updateStoragePaths({ dataDir: sharedNextcloud }, 'copy_existing')
    pcStore.updateSettings({
      personalOs: { ...pcStore.getSettings().personalOs, deviceName: 'RTX-PC', deviceRole: 'desktop_gpu' },
      voice: { ...pcStore.getSettings().voice, routerProvider: 'ollama', gamingMode: false }
    })
    pcStore.createTask({ title: 'Synced Nextcloud Task' })

    const macStore = new LernappStore(bootB)
    macStore.updateStoragePaths({ dataDir: sharedNextcloud }, 'use_target')
    macStore.updateSettings({
      personalOs: { ...macStore.getSettings().personalOs, deviceName: 'MacBook', deviceRole: 'laptop' },
      voice: { ...macStore.getSettings().voice, routerProvider: 'gemini', gamingMode: true }
    })

    // Re-open PC store -> MUST see the synced task from sharedNextcloud, yet KEEP its own RTX-PC device profile!
    const pcReloaded = new LernappStore(bootA)
    assert.equal(pcReloaded.getTasks().some((t) => t.title === 'Synced Nextcloud Task'), true)
    assert.equal(pcReloaded.getSettings().personalOs.deviceName, 'RTX-PC')
    assert.equal(pcReloaded.getSettings().personalOs.deviceRole, 'desktop_gpu')
    assert.equal(pcReloaded.getSettings().voice.gamingMode, false)

    // 2. iCal (.ics) parser + recurring weekly events
    const now = new Date()
    const yyyy = now.getFullYear()
    const mm = String(now.getMonth() + 1).padStart(2, '0')
    const dd = String(now.getDate()).padStart(2, '0')
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:evt-1',
      `DTSTART:${yyyy}${mm}${dd}T100000`,
      `DTEND:${yyyy}${mm}${dd}T113000`,
      'SUMMARY:Vorlesung Betriebssysteme',
      'LOCATION:HS 00-026',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n')
    const dayStart = new Date(yyyy, now.getMonth(), now.getDate(), 0, 0, 0)
    const dayEnd = new Date(yyyy, now.getMonth(), now.getDate(), 23, 59, 59)
    const events = parseIcsEvents(ics, { id: 'f1', name: 'Uni', color: '#38bdf8' }, dayStart, dayEnd)
    assert.equal(events.length, 1)
    assert.equal(events[0].title, 'Vorlesung Betriebssysteme')

    // Daily briefing includes calendar event + open task
    const briefing = buildDailyBriefing(pcReloaded, events)
    assert.match(briefing.spokenSummary, /Vorlesung Betriebssysteme/)
    assert.match(briefing.spokenSummary, /Synced Nextcloud Task/)

    // 3. Local Sandbox full-text content search
    const noteFile = path.join(sharedNextcloud, 'Betriebssysteme_Notizen.md')
    fs.writeFileSync(noteFile, '# Synchronisation\nEin Semaphor steuert den Zugriff auf geteilte Ressourcen.\n', 'utf8')
    const hits = searchContentInSandbox(
      'Semaphor',
      [sharedNextcloud],
      {
        enabled: true,
        allowedRoots: [sharedNextcloud],
        blockOutsideAccess: true,
        autoIncludeSpaceRoots: false,
        installClaudeHook: false
      },
      [sharedNextcloud]
    )
    assert.equal(hits.length, 1)
    assert.equal(hits[0].lineNumber, 2)
    assert.match(hits[0].snippet, /Semaphor/)

    // 4. Voice commands: Gaming mode (stops Ollama & unloads Whisper), Inbox capture, Routine, & History
    pcReloaded.updateSettings({
      voice: { ...pcReloaded.getSettings().voice, smartRouterEnabled: true, routerProvider: 'heuristic' }
    })
    let ollamaStopped = false
    const gamingRes = await processSmartVoiceCommand({
      transcript: 'Gaming Modus an',
      store: pcReloaded,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      onStopOllama: async () => {
        ollamaStopped = true
      }
    })
    assert.equal(ollamaStopped, true)
    assert.equal(pcReloaded.getSettings().voice.gamingMode, true)
    assert.equal(gamingRes.uiActions.some((a) => a.type === 'unload_whisper'), true)

    const inboxRes = await processSmartVoiceCommand({
      transcript: 'Merk dir: Homeserver Web-App für Handy bauen',
      store: pcReloaded,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' }
    })
    assert.equal(pcReloaded.getInbox().length, 1)
    assert.match(inboxRes.spokenReply, /Homeserver Web-App/)
    assert.ok(getAssistantHistory().length >= 2)

    // 5. Fallback Anki extraction from study text
    const extracted = await extractAnkiCardsFromText(
      '- Semaphor: Synchronisationsprimitiv mit nicht-negativem Zähler.\n- Mutex: Binäre Sperre für wechselseitigen Ausschluss.',
      pcReloaded
    )
    assert.equal(extracted.length, 2)

    // 6. Subfolder opening inside an allowed parent folder ("Elektronik Lab 1 Bericht Ordner in VS Code")
    const elektronikRoot = path.join(sharedNextcloud, 'Elektronik')
    const lab1BerichtDir = path.join(elektronikRoot, 'Praktikum', 'Lab 1', 'Bericht')
    fs.mkdirSync(lab1BerichtDir, { recursive: true })
    fs.writeFileSync(path.join(lab1BerichtDir, 'bericht.tex'), '\\documentclass{article}', 'utf8')
    pcReloaded.createModule({
      spaceId: DEFAULT_LEARNING_SPACE_ID,
      name: 'Elektronik',
      folderPath: elektronikRoot
    })
    pcReloaded.updateSettings({
      sandbox: {
        enabled: true,
        allowedRoots: [elektronikRoot],
        blockOutsideAccess: true,
        autoIncludeSpaceRoots: true,
        installClaudeHook: false
      },
      appLauncher: {
        enabled: true,
        searchEngine: 'google',
        allowOpenFilesInSandbox: true,
        apps: [
          {
            id: 'app-vscode',
            name: 'VS Code',
            executablePath: 'C:\\Program Files\\Microsoft VS Code\\Code.exe',
            aliases: ['vs code', 'vscode', 'code'],
            category: 'editor',
            enabled: true,
            isBrowser: false,
            detected: true
          }
        ]
      }
    })
    const folderRes = await processSmartVoiceCommand({
      transcript: 'Öffne meinen Elektronik Lab 1 Bericht Ordner in VS Code',
      store: pcReloaded,
      ctx: { activeSpaceId: DEFAULT_LEARNING_SPACE_ID, activeModuleId: null, activeView: 'hub' },
      dryRunAppLaunch: true
    })
    assert.match(folderRes.spokenReply, /Ordner Bericht mit VS Code/i)
  } finally {
    resetVoiceMemory()
    fs.rmSync(bootA, { recursive: true, force: true })
    fs.rmSync(bootB, { recursive: true, force: true })
    fs.rmSync(sharedNextcloud, { recursive: true, force: true })
  }
})

test('Proxmox Central T3 Mode: mapLocalPathToRemote & device-local isolation', () => {
  // 1. Windows <-> Linux Proxmox LXC path mapping
  const winRules = [
    { localPrefix: 'C:\\Users\\login\\Nextcloud', remotePrefix: '/srv/nextcloud' },
    { localPrefix: '/Users/alex/Nextcloud/', remotePrefix: '/srv/nextcloud/' }
  ]
  assert.equal(
    mapLocalPathToRemote('C:\\Users\\login\\Nextcloud\\Projekte\\Lernapp', winRules),
    '/srv/nextcloud/Projekte/Lernapp'
  )
  assert.equal(
    mapLocalPathToRemote('c:\\users\\login\\nextcloud', winRules),
    '/srv/nextcloud'
  )
  assert.equal(
    mapLocalPathToRemote('/Users/alex/Nextcloud/Studium/Elektronik', winRules),
    '/srv/nextcloud/Studium/Elektronik'
  )
  // Prefix boundary check: must not match "Nextcloud2"
  assert.equal(
    mapLocalPathToRemote('C:\\Users\\login\\Nextcloud2\\Projekte', winRules),
    'C:\\Users\\login\\Nextcloud2\\Projekte'
  )

  // 2. Device-local isolation between PC and Laptop sharing Nextcloud state.json
  const bootPC = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-t3-pc-'))
  const bootLaptop = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-t3-laptop-'))
  const sharedData = fs.mkdtempSync(path.join(os.tmpdir(), 'lernapp-t3-shared-'))
  try {
    const pc = new LernappStore(bootPC)
    pc.updateStoragePaths({ dataDir: sharedData }, 'copy_existing')
    pc.updateSettings({
      t3Mode: 'remote',
      t3RemoteUrl: 'http://192.168.178.50:4331',
      t3RemoteHubUrl: 'http://192.168.178.50:4330',
      t3RemoteHubToken: 'secret-token-pc',
      pathMappings: [{ localPrefix: 'C:\\Users\\login\\Nextcloud', remotePrefix: '/srv/nextcloud' }]
    })

    const laptop = new LernappStore(bootLaptop)
    laptop.updateStoragePaths({ dataDir: sharedData }, 'use_target')
    // Laptop keeps its own local device-profile.json instead of inheriting PC's Windows path mapping
    assert.equal(laptop.getSettings().t3Mode, 'local')
    assert.deepEqual(laptop.getSettings().pathMappings, [])

    const pcReloaded = new LernappStore(bootPC)
    assert.equal(pcReloaded.getSettings().t3Mode, 'remote')
    assert.equal(pcReloaded.getSettings().t3RemoteUrl, 'http://192.168.178.50:4331')
    assert.equal(pcReloaded.getSettings().pathMappings.length, 1)

    const mgr = new T3Manager(pcReloaded.getSettings())
    assert.equal(mgr.isRemoteMode(), true)
    assert.equal(mgr.getEffectiveTargetUrl(), 'http://192.168.178.50:4331')
  } finally {
    fs.rmSync(bootPC, { recursive: true, force: true })
    fs.rmSync(bootLaptop, { recursive: true, force: true })
    fs.rmSync(sharedData, { recursive: true, force: true })
  }
})
