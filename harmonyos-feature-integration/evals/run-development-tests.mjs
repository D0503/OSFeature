import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { verifyDevelopment, parseDevelopmentArgs, inspectVerification } from "../scripts/verify-development.mjs"
import { buildStages, runHvigorBuild } from "../scripts/lib/hvigor-build.mjs"
import { navigate, resolveDevecoNodeEntry, validateNavigation } from "../scripts/lib/development-device.mjs"
import { cacheDirectory, fileHash, loadCollection, validateChanges } from "../scripts/lib/development-report.mjs"
import { parseDevecoJson } from "../scripts/lib/deveco-json.mjs"

const root = await mkdtemp(join(tmpdir(), "os-feature-tests-"))
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64")

async function devecoFixture(name, { manifest, entries }) {
  const wrapperDirectory = join(root, "devecocli", name)
  const packageRoot = join(wrapperDirectory, "node_modules", "@deveco", "deveco-cli")
  await mkdir(packageRoot, { recursive: true })
  if (manifest !== undefined) await writeFile(join(packageRoot, "package.json"), JSON.stringify(manifest))
  for (const entry of entries) {
    const path = join(packageRoot, entry)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, "")
  }
  return { wrapper: join(wrapperDirectory, "devecocli.cmd"), packageRoot }
}

const manifestEntry = await devecoFixture("manifest", { manifest: { bin: { devecocli: "bin/main.js" } }, entries: ["bin/main.js", "cli.js"] })
assert.equal(await resolveDevecoNodeEntry(manifestEntry.wrapper), join(manifestEntry.packageRoot, "bin", "main.js"))
const rootEntry = await devecoFixture("root", { manifest: { bin: "missing.js" }, entries: ["cli.js"] })
assert.equal(await resolveDevecoNodeEntry(rootEntry.wrapper), join(rootEntry.packageRoot, "cli.js"))
const legacyEntry = await devecoFixture("legacy", { entries: ["dist/cli.js"] })
assert.equal(await resolveDevecoNodeEntry(legacyEntry.wrapper), join(legacyEntry.packageRoot, "dist", "cli.js"))
const invalidEntry = await devecoFixture("invalid", { manifest: { bin: "../../outside.js" }, entries: [] })
await assert.rejects(resolveDevecoNodeEntry(invalidEntry.wrapper), /package\.json bin、cli\.js、dist\/cli\.js/)
const changes = {
  schemaVersion: "1.0", page: "首页", component: "Tabs", category: "悬浮 Tab", effect: "底部悬浮材质", files: ["entry/src/main/ets/pages/Home.ets"],
  before: { sdk: 26, compile: 26, target: 26, compatible: 26 },
  fallback: ["low-api", "unsupported", "disabled"].map((condition) => ({ condition, behavior: "保留原布局与交互", status: "passed", evidence: "测试夹具中的独立回退观察" }))
}
const nav = { schemaVersion: "1.0", steps: [{ stepId: "home", action: "wait", timeoutMs: 1, expectPage: { by: "id", value: "home-page" } }] }
const inspection = { localSdk: { status: "valid", apiVersion: 26, path: root }, api: { compile: 26, target: 26, compatible: 26 }, modules: [{ name: "entry", type: "entry" }] }
let calls = [], builds = 0
const options = {
  deploymentDiscoverer: async () => ({ modules: [] }),
  deploymentPlanner: async () => ({ modules: [] }),
  deploymentRunner: async (_project, _run, call) => {
    const result = await call(["fixture-deployment"])
    if (result.exitCode !== 0) throw new Error("fixture deployment failed")
    return { plan: {}, launchArgs: ["fixture-launch"] }
  },
  inspector: async () => ({ inspection, compatibility: { availableRoutes: ["arkui"], routes: { arkui: { minApi: 26 } } }, staticResult: { counts: { fail: 0, warn: 0 }, checks: [] } }),
  buildRunner: async () => { builds++; return { exitCode: 0, stdout: "build passed" } },
  commandRunner: async (args) => {
    calls.push(args)
    if (args[1] === "screenshot") await writeFile(args[args.indexOf("--path") + 1], png)
    if (args[0] === "device") return { exitCode: 0, stdout: JSON.stringify({ name: "测试手机", osVersion: "API 26" }), stderr: "" }
    return { exitCode: 0, stdout: args[1] === "layout" ? JSON.stringify({ attributes: { id: "home-page", bounds: "[0,0][100,100]" } }) : "HarmonyOS API 26", stderr: "" }
  }, pause: async () => {}
}
const request = (name) => ({ project: root, feature: "immersive-light", route: "arkui", goal: "首页悬浮栏", changes: structuredClone(changes), output: join(root, name), executeBuild: true, executeRun: true, device: "test-device", navigate: nav, captureScreenshot: true, captureLayout: true })
const success = await verifyDevelopment(request("success"), options)
assert.equal(success.status, "inconclusive", "截图不自动通过")
assert.equal(builds, 1)
assert.ok(calls.some((a) => a[0] === "fixture-deployment"))
const screenshot = success.evidence.find((e) => e.type === "screenshot")
assert.equal(screenshot.purpose, "target", "执行器采集的效果截图应明确标记用途")
const log = success.evidence.find((e) => e.type === "runtime_log")
const refs = (e) => [{ id: e.id, sha256: e.sha256 }]
const judgment = { schemaVersion: "1.0", runId: success.runId, goal: "首页悬浮栏", visual: { status: "passed", summary: "测试观察通过", evidence: refs(screenshot) }, runtime: { status: "passed", summary: "测试交互通过", evidence: refs(log) } }
const oldCalls = calls.length
const resume = { project: root, output: request("success").output, resume: success.runId, judgment }
const completed = await verifyDevelopment(resume, options)
assert.equal(completed.status, "passed")
assert.equal(calls.length, oldCalls, "补录不调用设备")
assert.equal(builds, 1, "补录不构建")
assert.deepEqual((await readdir(request("success").output)).sort(), ["evidence", "integration-report.md"])
const markdown = await readFile(completed.report, "utf8")
for (const title of ["沉浸光感改造汇总", "沉浸光感类别", "视觉验证结果", "升级与兼容", "SDK/API 未升级", '<img src="evidence/', 'alt="目标页面截图" width="270"']) assert.ok(markdown.includes(title))
await assert.rejects(verifyDevelopment({ ...resume, judgment: { ...judgment, runId: "old" } }, options), /runId/)
await assert.rejects(verifyDevelopment({ ...resume, executeRun: true }, options), /resume/)
const wrong = structuredClone(judgment)
wrong.visual.evidence[0].sha256 = "wrong"
await assert.rejects(verifyDevelopment({ ...resume, judgment: wrong }, options), /哈希/)

for (const scenario of ["sdk", "static", "build", "install", "navigate", "screenshot", "device"]) {
  calls = []
  const opts = { ...options }
  if (["sdk", "static"].includes(scenario)) opts.inspector = async () => {
    const result = await options.inspector()
    if (scenario === "sdk") result.compatibility.availableRoutes = []
    else result.staticResult.counts.fail = 1
    return result
  }
  if (scenario === "build") opts.buildRunner = async () => ({ exitCode: 1, stderr: "compile error" })
  if (["install", "navigate", "screenshot"].includes(scenario)) opts.commandRunner = async (args) => {
    if ((scenario === "install" && args[0] === "fixture-deployment") || (scenario === "screenshot" && args[1] === "screenshot")) { calls.push(args); return { exitCode: 1, stderr: "test failure" } }
    if (scenario === "navigate" && args[1] === "layout") { calls.push(args); return { exitCode: 0, stdout: '{"id":"wrong-page"}' } }
    return options.commandRunner(args)
  }
  const req = request(scenario)
  if (scenario === "device") delete req.device
  const result = await verifyDevelopment(req, opts)
  assert.notEqual(result.status, "passed")
  assert.equal(result.evidence.some((e) => e.type === "screenshot"), false)
  if (["sdk", "static", "build", "device"].includes(scenario)) assert.equal(calls.length, 0)
  if (["install", "navigate"].includes(scenario)) assert.equal(calls.some((a) => a[1] === "screenshot"), false)
  await assert.rejects(verifyDevelopment({ project: root, output: req.output, resume: result.runId, judgment: { ...judgment, runId: result.runId } }, opts))
}

const popupChanges = { ...structuredClone(changes), component: "Popup", category: "弹窗", effect: "配置弹窗材质" }
const second = await verifyDevelopment({ ...request("success"), goal: "弹窗材质", changes: popupChanges }, options)
let content = await readFile(second.report, "utf8")
assert.ok(content.includes("首页悬浮栏") && content.includes("弹窗材质"))
assert.equal((content.match(/\| 回退条件 \|/g) ?? []).length, 1, "回退表按工程只保留一份")
assert.equal((content.match(/\| 项目 \| 改造前 \| 改造后 \|/g) ?? []).length, 1, "版本对照只保留一份")
assert.ok(content.includes("首页悬浮栏：保留原布局与交互") && content.includes("弹窗材质：保留原布局与交互"), "保留行为合并所有改造项")
const again = await verifyDevelopment({ ...request("success"), captureScreenshot: false }, options)
await assert.rejects(verifyDevelopment(resume, options), /不存在/)
content = await readFile(again.report, "utf8")
assert.equal((content.match(/### 首页悬浮栏/g) ?? []).length, 1, "视觉结果只保留当前项，升级与兼容不再按目标分节")
assert.equal((await readdir(join(request("success").output, "evidence"))).length, 1, "另一目标仍引用同图")
await verifyDevelopment({ ...request("success"), goal: "弹窗材质", changes: popupChanges, captureScreenshot: false }, options)
assert.equal((await readdir(join(request("success").output, "evidence"))).length, 0, "清理失去引用的截图")

// A display-name change updates the same item, including a previous failure.
const renamed = await verifyDevelopment({ ...request("success"), goal: "主页悬浮导航重验", captureScreenshot: false }, options)
content = await readFile(renamed.report, "utf8")
assert.ok(!content.includes("首页悬浮栏"))
assert.ok(content.includes("弹窗材质") && content.includes("主页悬浮导航重验"))
const stableRequest = { ...request("stable"), changes: { ...structuredClone(changes), id: "main-tabs", before: { ...changes.before, target: 22 } } }
const failedStable = await verifyDevelopment(stableRequest, { ...options, buildRunner: async () => ({ exitCode: 1, failedStage: "hvigor build", stderr: "RAW_BUILD_ERROR" }) })
const failedReport = await readFile(failedStable.report, "utf8")
assert.ok(failedReport.includes("停止于HAP 打包"))
assert.ok(!failedReport.includes("RAW_BUILD_ERROR"))
const stable = await verifyDevelopment({ ...stableRequest, goal: "更新后的标题", changes: { ...structuredClone(changes), id: "main-tabs", page: "主入口" } }, options)
content = await readFile(stable.report, "utf8")
assert.ok(!content.includes("RAW_BUILD_ERROR") && !content.includes("首页悬浮栏"))
assert.ok(content.includes("| target API | 22 | 26 |"), "重验保留改造前基线")
assert.ok(content.includes("已实施配置") && content.includes("| 未确认 | 未确认 |"))
await assert.rejects(verifyDevelopment({ project: root, output: stableRequest.output, resume: failedStable.runId, judgment: { ...judgment, runId: failedStable.runId } }, options), /不存在/)
const sibling = await verifyDevelopment({ ...stableRequest, goal: "另一实例", changes: { ...stableRequest.changes, id: "other-tabs" } }, options)
content = await readFile(sibling.report, "utf8")
assert.ok(content.includes("更新后的标题") && content.includes("另一实例"), "同页同类的不同实例不能合并")
const duplicateOutput = join(root, "duplicate-ids")
const duplicateFirst = await verifyDevelopment({ ...request("duplicate-ids"), output: duplicateOutput, changes: { ...structuredClone(changes), id: "old-id", before: { ...changes.before, compile: 23 } } }, options)
const duplicateLatest = await verifyDevelopment({ ...request("duplicate-ids"), output: duplicateOutput, changes: { ...structuredClone(changes), id: "new-id" }, captureScreenshot: false }, options)
content = await readFile(duplicateLatest.report, "utf8")
assert.equal((content.match(/### 首页悬浮栏/g) ?? []).length, 1, "同名同配置改造项的历史 ID 不应产生重复报告")
assert.equal((await loadCollection(duplicateOutput, root)).collection.runs.length, 1)
assert.equal((await loadCollection(duplicateOutput, root)).collection.runs[0].changes.before.compile, 23, "合并重复项时保留首次已知改造前版本")
await assert.rejects(verifyDevelopment({ project: root, output: duplicateOutput, resume: duplicateFirst.runId, judgment }, options), /不存在/)
assert.throws(() => validateChanges({ ...changes, id: " " }), /稳定标识/)

// Legacy duplicate records collapse without fuzzy matching unrelated components.
const cachedPath = join(cacheDirectory(request("success").output), "collection.json")
const cached = JSON.parse(await readFile(cachedPath, "utf8"))
cached.runs.unshift({ ...cached.runs.at(-1), runId: "stale-run", goal: "过期标题" })
await writeFile(cachedPath, JSON.stringify(cached))
const loaded = await loadCollection(request("success").output, root)
assert.equal(loaded.collection.runs.length, 2)
assert.ok(!loaded.collection.runs.some((r) => r.runId === "stale-run"))

// Correcting a Hvigor-style module argument replaces that failed attempt.
const moduleRetryRequest = { ...request("module-retry"), module: "entry@default", changes: { ...structuredClone(changes), id: "module-tabs", before: { ...changes.before, target: 22 } } }
const invalidModuleRun = await verifyDevelopment(moduleRetryRequest, { ...options, buildRunner: async () => ({ exitCode: 1, stderr: "构建选择参数无效: entry@default" }) })
const moduleRetry = await verifyDevelopment({ ...moduleRetryRequest, module: "entry", changes: { ...structuredClone(changes), id: "module-tabs" } }, options)
const moduleReport = await readFile(moduleRetry.report, "utf8")
assert.equal((moduleReport.match(/### 首页悬浮栏/g) ?? []).length, 1)
assert.ok(!moduleReport.includes("构建失败"))
assert.ok(moduleReport.includes("| target API | 22 | 26 |"))
const moduleCache = join(cacheDirectory(moduleRetryRequest.output), "collection.json")
const moduleCollection = JSON.parse(await readFile(moduleCache, "utf8"))
const legacyModuleRun = { ...structuredClone(moduleCollection.runs[0]), runId: invalidModuleRun.runId, module: "entry@default" }
moduleCollection.runs.unshift(legacyModuleRun)
await writeFile(moduleCache, JSON.stringify(moduleCollection))
assert.equal((await loadCollection(moduleRetryRequest.output, root)).collection.runs.length, 1, "已存在的默认 target 重复项也应合并")
await verifyDevelopment({ ...moduleRetryRequest, module: "other-entry" }, options)
assert.equal((await loadCollection(moduleRetryRequest.output, root)).collection.runs.length, 2, "不同模块仍分别验证")
await verifyDevelopment({ ...moduleRetryRequest, module: "entry@tablet" }, options)
assert.equal((await loadCollection(moduleRetryRequest.output, root)).collection.runs.length, 3, "非默认 target 不作模糊合并")

// Runtime details survive regeneration for ordinary features as well.
const detailed = await verifyDevelopment(request("runtime-details"), options)
const detailedLog = detailed.evidence.find((e) => e.type === "runtime_log")
const detailJudgment = { schemaVersion: "1.0", runId: detailed.runId, goal: "首页悬浮栏", runtime: { status: "passed", summary: "滚动交互已验证", evidence: refs(detailedLog), observations: [{ scenario: "scroll", note: "滚动到底部后末项按钮可点击", evidence: refs(detailedLog) }] } }
const detailedDone = await verifyDevelopment({ project: root, output: request("runtime-details").output, resume: detailed.runId, judgment: detailJudgment }, options)
assert.ok((await readFile(detailedDone.report, "utf8")).includes("滚动到底部后末项按钮可点击"))
await assert.rejects(verifyDevelopment({ project: root, output: request("runtime-details").output, resume: detailed.runId, judgment: { ...detailJudgment, runtime: { ...detailJudgment.runtime, observations: [{ scenario: "scroll", note: "无效引用", evidence: [{ id: "foreign", sha256: "foreign" }] }] } } }, options), /运行观察必须引用/)

const readableOptions = { ...options,
  inspector: async () => ({ ...(await options.inspector()), staticResult: { counts: { fail: 0, warn: 1 }, checks: [{ id: "scrollable-tab-tail-clearance", status: "warn", message: "RAW_ENGLISH_STATIC_DETAIL", evidence: [{ path: "Home.ets", line: 12 }] }] } }),
  commandRunner: async (args) => args[0] === "device" ? { exitCode: 0, stdout: JSON.stringify({ name: "测试手机", serial: "RAW_SERIAL", osVersion: "API 26" }) } : options.commandRunner(args)
}
const readable = await verifyDevelopment(request("readable"), readableOptions)
content = await readFile(readable.report, "utf8")
assert.ok(content.includes("设备：测试手机；系统：API 26"))
assert.ok(content.includes("逐页验证真实滚动容器") && content.includes("Home.ets:12"))
assert.ok(!content.includes("RAW_ENGLISH_STATIC_DETAIL") && !content.includes("RAW_SERIAL"))
assert.ok(content.includes("等待 AI 实际阅读"), "未判读的截图不能通过")
assert.equal((content.match(/等待 AI 实际阅读/g) ?? []).length, 1, "不重复输出视觉结论")

// Static reviews belong to one run; every new target requires its own review.
const reviewJudgment = { schemaVersion: "1.0", runId: readable.runId, goal: "首页悬浮栏", staticReview: { results: [{ id: "scrollable-tab-tail-clearance", status: "passed", note: "已逐页确认补偿归属唯一滚动容器" }] } }
const reviewed = await verifyDevelopment({ project: root, output: request("readable").output, resume: readable.runId, judgment: reviewJudgment }, readableOptions)
content = await readFile(reviewed.report, "utf8")
assert.ok(content.includes("已复核通过") && content.includes("已逐页确认补偿归属唯一滚动容器"))
assert.ok(content.includes("静态检查通过，warn 项已全部复核"))
assert.ok(!content.includes("待核对"))
const inherited = await verifyDevelopment({ ...request("readable"), goal: "弹窗材质", changes: popupChanges }, readableOptions)
content = await readFile(inherited.report, "utf8")
assert.ok(content.includes("已复核通过"), "报告保留原目标已完成的复核")
assert.ok(content.includes("待核对"), "新增目标不能继承原目标的复核")
assert.equal((await loadCollection(request("readable").output, root)).collection.runs.find(r => r.runId === inherited.runId).checks.static.status, "inconclusive")
await assert.rejects(verifyDevelopment({ project: root, output: request("readable").output, resume: inherited.runId, judgment: { ...reviewJudgment, runId: inherited.runId, goal: "弹窗材质", staticReview: { results: [{ id: "version-guard", status: "passed", note: "不存在" }] } } }, readableOptions), /不存在或不是 warn/)
const failedRun = await verifyDevelopment(request("review-failed"), readableOptions)
await assert.rejects(verifyDevelopment({ project: root, output: request("review-failed").output, resume: failedRun.runId, judgment: { schemaVersion: "1.0", runId: failedRun.runId, goal: "首页悬浮栏", staticReview: { results: [{ id: "scrollable-tab-tail-clearance", status: "passed" }] } } }, readableOptions), /note/)
const failedReview = await verifyDevelopment({ project: root, output: request("review-failed").output, resume: failedRun.runId, judgment: { schemaVersion: "1.0", runId: failedRun.runId, goal: "首页悬浮栏", staticReview: { results: [{ id: "scrollable-tab-tail-clearance", status: "failed", note: "发现列表外固定占位" }] } } }, readableOptions)
assert.equal(failedReview.status, "failed")
content = await readFile(failedReview.report, "utf8")
assert.ok(content.includes("复核确认问题") && content.includes("发现列表外固定占位"))

const incomplete = await verifyDevelopment(request("incomplete"), { ...options, inspector: async () => ({ ...(await options.inspector()), inspection: { ...inspection, api: { ...inspection.api, target: null } } }) })
content = await readFile(incomplete.report, "utf8")
assert.ok(content.includes("版本信息不完整，无法确认是否升级"))
assert.ok(!content.includes("SDK/API 变更如上表"))
await assert.rejects(verifyDevelopment({ ...request("success"), project: join(root, "other") }, options), /其他工程/)
assert.throws(() => validateNavigation({ ...nav, steps: [{ stepId: "bad", action: "wait", timeoutMs: 1 }] }), /expectPage/)
assert.throws(() => parseDevelopmentArgs(["--unknown"]), /未知/)
assert.equal(parseDevelopmentArgs(["--execute-build"]).executeBuild, true)

const tools = { node: "node", ohpm: "ohpm.js", hvigor: "hvigor.js", env: {} }
const selection = { product: "default", buildMode: "debug", module: "entry", modules: inspection.modules }
const stages = buildStages(tools, selection)
assert.ok(stages.slice(1).every((s) => s.args.includes("--no-daemon")))
assert.ok(stages[2].args.includes("assembleHap"))
let stageCalls = 0
const failedBuild = await runHvigorBuild(root, selection, { tools, runner: async () => { stageCalls++; return { exitCode: 1, stderr: "failure" } } })
assert.equal(stageCalls, 1)
assert.equal(failedBuild.failedStage, "ohpm install")
const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures")
for (const route of ["arkui", "hds"]) {
  const result = await inspectVerification({ project: join(fixtures, route === "arkui" ? "api26-arkui" : "api23-hds"), feature: "immersive-light", route, sdk: join(fixtures, route === "arkui" ? "sdk-api26" : "sdk-api23") })
  assert.ok(result.compatibility.availableRoutes.includes(route))
  assert.equal(result.staticResult.route, route)
}
const actionCalls = []
const actionNavigation = { schemaVersion: "1.0", steps: [
  { stepId: "launch", action: "launch" },
  { stepId: "tap", action: "tap", locator: { by: "id", value: "home-page" } },
  { stepId: "input", action: "input", value: "hello", locator: { by: "id", value: "home-page" } },
  { stepId: "scroll", action: "swipe", direction: "up" },
  { stepId: "swipe", action: "swipe", from: [0, 100], to: [0, 0], expectPage: { by: "id", value: "home-page" } }
] }
await navigate(actionNavigation, async (args) => { actionCalls.push(args); return options.commandRunner(args) }, ["run", "--skip-build", "--device", "test-device"], "test-device")
assert.ok(actionCalls.some((a) => a[1] === "click" && a.slice(-2).join(",") === "50,50"))
assert.ok(actionCalls.some((a) => a[1] === "text" && a.includes("hello")))
assert.ok(actionCalls.some((a) => a[1] === "dircfling"))
assert.ok(actionCalls.some((a) => a[1] === "swipe"))
await assert.rejects(navigate(actionNavigation, async () => ({ exitCode: 0, stdout: '{"children":[{"id":"home-page","bounds":[0,0,10,10]},{"id":"home-page","bounds":[0,0,10,10]}]}' }), ["run"], "test-device"), /非唯一/)

const tamper = await verifyDevelopment(request("tamper"), options)
const tamperShot = tamper.evidence.find((e) => e.type === "screenshot")
await writeFile(tamperShot.path, "modified")
await assert.rejects(verifyDevelopment({ project: root, output: request("tamper").output, resume: tamper.runId, judgment: { ...judgment, runId: tamper.runId, visual: { ...judgment.visual, evidence: refs(tamperShot) } } }, options), /文件已丢失或内容不符/)

// Smart-reach visual verification is real-device only; developer real-device screenshots import as visual evidence.
const devShot = join(root, "dev-shot.png")
await writeFile(devShot, png)
assert.deepEqual(parseDevelopmentArgs(["--import-screenshot", "a.png", "--import-screenshot", "b.png"]).importScreenshot, ["a.png", "b.png"])
assert.equal(parseDevelopmentArgs(["--import-screenshot", "a.png", "--screenshot-purpose", "fallback"]).screenshotPurpose, "fallback")
assert.throws(() => parseDevelopmentArgs(["--device", "a", "--device", "b"]), /重复参数/)
const smartBase = { project: root, feature: "smart-reach", route: "holding-hand", goal: "侧边悬浮按钮握持手", changes: structuredClone(changes) }
const smartInspection = { ...inspection, api: { compile: 23, target: 23, compatible: 20 } }
const emulatorOptions = {
  ...options,
  inspector: async () => ({ inspection: smartInspection, compatibility: { availableRoutes: ["holding-hand"] }, staticResult: { counts: { fail: 0, warn: 0 }, checks: [] } }),
  commandRunner: async (args) => args[0] === "device" ? { exitCode: 0, stdout: JSON.stringify({ device: { name: "emulator", osVersion: "API 23" } }), stderr: "" } : options.commandRunner(args)
}
const emulatorRun = await verifyDevelopment({ ...smartBase, output: join(root, "sr-emulator"), executeBuild: true, executeRun: true, device: "emulator-1", navigate: nav, captureScreenshot: true }, emulatorOptions)
assert.equal(emulatorRun.status, "inconclusive")
assert.ok(emulatorRun.evidence.every((e) => e.type !== "screenshot"), "模拟器不采集智感握姿截图")
let smartReport = await readFile(emulatorRun.report, "utf8")
assert.ok(smartReport.includes("只能使用真机"))
assert.ok(smartReport.includes("（模拟器）"))
await assert.rejects(verifyDevelopment({ project: root, output: join(root, "sr-emulator"), resume: emulatorRun.runId, importScreenshot: [devShot] }, emulatorOptions), /真机/)
const fallbackOnEmulator = await verifyDevelopment({ project: root, output: join(root, "sr-emulator"), resume: emulatorRun.runId, importScreenshot: [devShot], screenshotPurpose: "fallback" }, emulatorOptions)
assert.equal((await loadCollection(join(root, "sr-emulator"), root)).collection.runs[0].checks.visual.status, "not_run", "回退导入不改变模拟器不能验收握姿效果的事实")
await assert.rejects(verifyDevelopment({ project: root, output: join(root, "sr-emulator"), resume: emulatorRun.runId, judgment: { schemaVersion: "1.0", runId: emulatorRun.runId, goal: smartBase.goal, visual: { status: "passed", summary: "误用模拟器回退截图", evidence: refs(fallbackOnEmulator.evidence.find((e) => e.purpose === "fallback")) } } }, emulatorOptions), /真机/)
const physicalOptions = { ...emulatorOptions, commandRunner: async (args) => args[0] === "device" ? { exitCode: 0, stdout: JSON.stringify({ device: { name: "Mate 真机", kind: "device", osVersion: "API 23" } }), stderr: "" } : options.commandRunner(args) }
assert.equal(parseDevelopmentArgs(["--screenshot-scenario", "左手"]).screenshotScenario, "左手")
let scenarioShot = 0
const scenarioOptions = { ...physicalOptions, commandRunner: async (args) => {
  if (args[1] === "screenshot") {
    await writeFile(args[args.indexOf("--path") + 1], Buffer.concat([png, Buffer.from([++scenarioShot])]))
    return { exitCode: 0, stdout: "", stderr: "" }
  }
  return physicalOptions.commandRunner(args)
} }
const scenarioOutput = join(root, "sr-scenarios")
const scenarioRun = await verifyDevelopment({ ...smartBase, output: scenarioOutput, executeBuild: true, executeRun: true, device: "phone-1", navigate: nav, captureScreenshot: true, screenshotScenario: "基线" }, scenarioOptions)
for (const scenario of ["左手", "右手"]) await verifyDevelopment({ project: root, output: scenarioOutput, resume: scenarioRun.runId, captureScreenshot: true, screenshotScenario: scenario }, scenarioOptions)
let scenarioCollection = (await loadCollection(scenarioOutput, root)).collection
assert.equal(scenarioCollection.runs[0].evidence.filter((e) => e.type === "screenshot").length, 3)
assert.equal((await readdir(join(scenarioOutput, "evidence"))).length, 3, "报告引用的三个场景截图均保留")
smartReport = await readFile(join(scenarioOutput, "integration-report.md"), "utf8")
for (const scenario of ["基线", "左手", "右手"]) assert.ok(smartReport.includes(`截图场景：${scenario}。`))
const oldLeft = scenarioCollection.runs[0].evidence.find((e) => e.scenario === "左手").sha256
await verifyDevelopment({ project: root, output: scenarioOutput, resume: scenarioRun.runId, captureScreenshot: true, screenshotScenario: "左手" }, scenarioOptions)
scenarioCollection = (await loadCollection(scenarioOutput, root)).collection
assert.equal(scenarioCollection.runs[0].evidence.filter((e) => e.type === "screenshot").length, 3)
assert.equal((await readdir(join(scenarioOutput, "evidence"))).length, 3)
assert.ok(!(await readdir(join(scenarioOutput, "evidence"))).includes(`${oldLeft}.png`), "同场景重采清理旧截图")
await assert.rejects(verifyDevelopment({ project: root, output: scenarioOutput, resume: scenarioRun.runId, captureScreenshot: true, screenshotScenario: "左手", device: "other-phone" }, scenarioOptions), /设备必须/)
await assert.rejects(verifyDevelopment({ project: root, output: join(root, "sr-emulator"), resume: emulatorRun.runId, captureScreenshot: true, screenshotScenario: "左手" }, emulatorOptions), /安装和目标页导航|真机/)
const manualBuilt = await verifyDevelopment({ ...smartBase, output: join(root, "sr-manual"), device: "phone-1", executeBuild: true }, physicalOptions)
const manualDevicePath = join(root, "sr-manual-device.json")
await writeFile(manualDevicePath, JSON.stringify({ device: { serial: "phone-1", kind: "device", deviceType: "phone" } }))
const manualDevice = { schemaVersion: "1.0", runId: manualBuilt.runId, goal: smartBase.goal, device: "phone-1", buildEvidence: refs(manualBuilt.evidence.find((e) => e.type === "build_log"))[0], provenance: "同一手机的原始设备查询信息", deviceInfo: "device", files: [{ key: "device", type: "device_info", path: manualDevicePath, sha256: await fileHash(manualDevicePath) }] }
const manualRun = await verifyDevelopment({ project: root, output: join(root, "sr-manual"), resume: manualBuilt.runId, manualEvidence: manualDevice, importScreenshot: [devShot, devShot] }, physicalOptions)
const manualShots = manualRun.evidence.filter((e) => e.type === "screenshot")
assert.equal(manualShots.length, 2, "可重复导入开发者真机截图")
assert.ok(manualShots.every((e) => e.origin === "developer"))
const manualRefs = manualShots.map((e) => ({ id: e.id, sha256: e.sha256 }))
const manualJudgment = { schemaVersion: "1.0", runId: manualRun.runId, goal: smartBase.goal, visual: { status: "passed", summary: "真机左右握姿均观察到按钮换边", evidence: manualRefs } }
await assert.rejects(verifyDevelopment({ project: root, output: join(root, "sr-manual"), resume: manualRun.runId, judgment: { ...manualJudgment, runtime: { status: "passed", summary: "测试交互通过", evidence: manualRefs } } }, physicalOptions), /安装或目标页导航/)
const manualDone = await verifyDevelopment({ project: root, output: join(root, "sr-manual"), resume: manualRun.runId, judgment: manualJudgment }, physicalOptions)
assert.equal(manualDone.status, "inconclusive", "安装导航未执行时整体保持未确认")
smartReport = await readFile(manualDone.report, "utf8")
assert.ok(smartReport.includes("截图来源：开发者按引导在真机采集并导入"))
assert.ok(smartReport.includes("真机左右握姿均观察到按钮换边"))
await assert.rejects(verifyDevelopment({ project: root, output: join(root, "sr-manual"), resume: manualRun.runId, importScreenshot: [join(root, "missing.png")] }, physicalOptions), /不存在/)
await writeFile(join(root, "not-png.txt"), "text")
await assert.rejects(verifyDevelopment({ project: root, output: join(root, "sr-manual"), resume: manualRun.runId, importScreenshot: [join(root, "not-png.txt")] }, physicalOptions), /PNG/)
const notices = "New cli version 1.3.9 available\nNew docs version 1.3.9 available, run `devecocli docs update` to upgrade"
const deviceJson = { name: "测试手机", deviceType: "phone", isEmulator: false }
for (const output of [
  JSON.stringify(deviceJson),
  `${JSON.stringify(deviceJson)}\r\n\r\n${notices}\r\n`,
  `\u001b[33mNew cli version 1.3.12 available, run \`devecocli update\` to update\u001b[0m\r\n${JSON.stringify(deviceJson)}`,
  `${notices}\n${JSON.stringify(deviceJson)}\n${notices}`,
]) assert.deepEqual(parseDevecoJson(output, "device"), deviceJson)
for (const output of [
  `${JSON.stringify(deviceJson)}\nERROR: device disconnected`,
  `${notices}\n{"name":`,
  `${JSON.stringify(deviceJson)}\n${JSON.stringify(deviceJson)}\n${notices}`,
  `${notices}\n{"error":"permission denied"}`,
]) assert.throws(() => parseDevecoJson(output, "device"), /设备信息输出解析失败/)
const tree = [{ attributes: { id: "home-page", text: '中文 [括号] 和 "引号"', bounds: "[0,0][100,100]" } }]
for (const output of [JSON.stringify(tree), `${JSON.stringify(tree)}\n${notices}`, `\u001b[33m${notices}\u001b[0m\n- Dumping layout…\n${JSON.stringify(tree)}`]) {
  assert.deepEqual(parseDevecoJson(output, "layout"), tree)
}
for (const output of ["", "[", '{"children":[}', `${JSON.stringify(tree)}\n[]`, `unrecognized warning\n${JSON.stringify(tree)}`, `${JSON.stringify(tree)}\nERROR: failed`, "null", '"text"', '{"error":"permission denied"}', '[1]']) {
  assert.throws(() => parseDevecoJson(output, "layout"), /组件树输出解析失败/)
}
const noticeText = [{ text: notices }]
assert.deepEqual(parseDevecoJson(JSON.stringify(noticeText, null, 2), "layout"), noticeText, "保留 JSON 字符串内的提示文本")
const noisyOptions = { ...options, commandRunner: async (args) => {
  const result = await options.commandRunner(args)
  return args[0] === "device" || args[1] === "layout" ? { ...result, stdout: `${result.stdout}\n${notices}`, stderr: "- Dumping layout…" } : result
} }
const noisy = await verifyDevelopment(request("noisy-json"), noisyOptions)
const noisyRun = (await loadCollection(request("noisy-json").output, root)).collection.runs[0]
assert.equal(noisyRun.checks.navigation.status, "passed")
assert.equal(noisyRun.deviceInfo.name, "测试手机")
assert.ok(noisy.evidence.some((e) => e.type === "screenshot"))
const originalOutput = await readFile(noisy.evidence.find((e) => e.type === "component_tree").path, "utf8")
assert.ok(originalOutput.includes(`\n${notices}\n--- stderr ---\n- Dumping layout…`), "保留原始提示并区分输出流")
for (const [name, result, expected] of [
  ["bad-layout", { exitCode: 0, stdout: "[" }, "组件树输出解析失败"],
  ["failed-layout", { exitCode: 1, stdout: JSON.stringify(tree) }, "组件树采集命令失败"],
  ["wrong-page", { exitCode: 0, stdout: '[{"id":"other-page"}]' }, "目标页面断言未命中"],
  ["two-layouts", { exitCode: 0, stdout: `${JSON.stringify(tree)}\n[]` }, "组件树输出解析失败"]
]) {
  const run = await verifyDevelopment(request(name), { ...options, commandRunner: async (args) => args[1] === "layout" ? result : options.commandRunner(args) })
  assert.equal(run.status, "failed")
  assert.ok(!run.evidence.some((e) => e.type === "screenshot"))
  assert.ok((await readFile(run.report, "utf8")).includes(expected))
}
const badDevice = await verifyDevelopment(request("bad-device-json"), { ...options, commandRunner: async (args) => args[0] === "device" ? { exitCode: 0, stdout: '{"error":"denied"}' } : options.commandRunner(args) })
assert.ok((await readFile(badDevice.report, "utf8")).includes("设备信息输出解析失败"))
assert.ok(!badDevice.evidence.some((e) => e.type === "screenshot"))
const stderrOnly = await verifyDevelopment(request("stderr-only-notice"), { ...options, commandRunner: async (args) => ({ ...await options.commandRunner(args), stderr: notices }) })
assert.ok(stderrOnly.evidence.some((e) => e.type === "screenshot"), "stderr 提示不参与 JSON 解析")
const resumeQuery = { project: root, output: scenarioOutput, resume: scenarioRun.runId, captureScreenshot: true, screenshotScenario: "左手" }
await verifyDevelopment(resumeQuery, { ...scenarioOptions, commandRunner: async (args) => {
  const result = await scenarioOptions.commandRunner(args)
  return args[0] === "device" ? { ...result, stdout: `${result.stdout}\n${notices}` } : result
} })
const beforeBadQuery = (await loadCollection(scenarioOutput, root)).collection.runs[0].evidence.length
await assert.rejects(verifyDevelopment(resumeQuery, { ...scenarioOptions, commandRunner: async () => ({ exitCode: 0, stdout: '{"device":', stderr: "query diagnostic" }) }), /设备信息输出解析失败/)
const afterBadQuery = (await loadCollection(scenarioOutput, root)).collection.runs[0]
assert.equal(afterBadQuery.evidence.length, beforeBadQuery + 1)
assert.ok((await readFile(afterBadQuery.evidence.at(-1).path, "utf8")).includes('--- stdout ---\n{"device":\n--- stderr ---\nquery diagnostic'))
console.log(JSON.stringify({ status: "passed" }))
