// AI Software Factory — Native Herdr Mod (GPUI)
// Controls factory-cli.js (Patrón A/B, 3-step Express + Autopilot + Deterministic Gate + Artifacts)
// directly inside Herdr without opening a separate web UI.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import {
  spaces,
  panes,
  focused,
  theme,
  run,
  exec,
  home,
  readTextFile,
  props,
  shared,
  setShared,
  openOverlay,
  closeOverlay,
  notify,
  playSound,
  checking,
  window as appWindow,
} from "herdr";
import { markInterrupted, isLiveBlocked, isLiveFailed, isUserStop, isStaleRun, staleNotice, retryTarget, mainActions } from "./state.js";

const NOTIFIED_RUNS = new Set();

function defaultCliPath() {
  return joinPath(home(), ".ai-factory", "bin", "factory-cli.js");
}

function defaultRunnerPath() {
  return joinPath(home(), ".ai-factory", "bin", "factory-herdr-run.js");
}

const PRESETS = [
  {
    id: "pattern-a",
    short: "Patrón A",
    hint: "Opus Spec/Audit · Gemini Build",
    agents: { discover: "gemini", spec: "opus", plan: "gemini", "test-gen": "gemini", build: "gemini", qa: "gemini", audit: "opus" },
  },
  {
    id: "pattern-b",
    short: "Patrón B",
    hint: "Opus Plan/Build · Gemini Audit",
    agents: { discover: "gemini", spec: "gemini", plan: "opus", "test-gen": "gemini", build: "opus", qa: "gemini", audit: "gemini" },
  },
  {
    id: "full-gemini",
    short: "Full Gemini",
    hint: "0% cuota Claude",
    agents: { discover: "gemini", spec: "gemini", plan: "gemini", "test-gen": "gemini", build: "gemini", qa: "gemini", audit: "gemini" },
  },
  {
    id: "claude-heavy",
    short: "Claude Heavy",
    hint: "Opus/Sonnet · Gemini Audit",
    agents: { discover: "gemini", spec: "opus", plan: "sonnet", "test-gen": "sonnet", build: "sonnet", qa: "gemini", audit: "gemini" },
  },
];

const EFFORTS = [
  { id: "low", label: "Bajo" },
  { id: "medium", label: "Medio" },
  { id: "high", label: "Alto" },
  { id: "max", label: "Máx" },
];

const ARTIFACT_FILES = [
  { key: "spec", file: "spec.md", label: "spec.md" },
  { key: "plan", file: "plan.md", label: "plan.md" },
  { key: "intent", file: "intent.md", label: "intent.md" },
  { key: "qa", file: "qa-report.md", label: "qa-report.md" },
];

function joinPath(base, ...parts) {
  if (!base) return "";
  const sep = base.includes("\\") ? "\\" : "/";
  let out = base.replace(/[\\/]+$/, "");
  for (const p of parts) {
    if (!p) continue;
    out += sep + String(p).replace(/^[\\/]+|[\\/]+$/g, "").replace(/[\\/]+/g, sep);
  }
  return out;
}

function getActiveContext() {
  const f = focused();
  const allSpaces = spaces();
  const activeSpace = allSpaces.find((s) => s.id === f?.space) ?? allSpaces.find((s) => s.active) ?? allSpaces[0] ?? null;
  const allPanes = panes();
  const activePane = allPanes.find((p) => p.pane === f?.pane) ?? allPanes.find((p) => p.focused) ?? null;
  const folder = f?.cwd || activePane?.cwd || activeSpace?.folder || "";
  const branch = activePane?.branch || activeSpace?.branch || "";
  const name = activeSpace?.name || (folder ? folder.split(/[\\/]/).pop() : "Sin proyecto");
  const machine = activeSpace?.machine ?? null;
  return { space: activeSpace, folder, branch, name, machine };
}

function parsePlanProgress(text) {
  const lines = String(text || "").split(/\r?\n/);
  let done = 0;
  let pending = 0;
  let nextTask = "";
  for (const l of lines) {
    if (/^\s*[-*]\s*\[[xX]\]\s+/.test(l)) {
      done += 1;
    } else if (/^\s*[-*]\s*\[\s\]\s+/.test(l)) {
      pending += 1;
      if (!nextTask) {
        nextTask = l.replace(/^\s*[-*]\s*\[\s\]\s+/, "").trim();
      }
    }
  }
  return { done, pending, total: done + pending, nextTask };
}

function checkSpecStatus(text) {
  const trimmed = String(text || "").trim();
  if (
    !trimmed ||
    (trimmed.includes("<!-- Flujo de datos") && trimmed.includes("<!-- Firmas, endpoints") && trimmed.length < 750)
  ) {
    return { ready: false, warning: "Vacía" };
  }
  if (/^##\s*(Preguntas Cr[ií]ticas Abiertas|Open Questions)/im.test(trimmed)) {
    return { ready: false, warning: "Preguntas abiertas" };
  }
  return { ready: true, warning: "" };
}

function fmtTok(n) {
  const num = Number(n || 0);
  if (!num) return "";
  if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

function agentBadgeLabel(agent) {
  if (agent === "opus") return "Opus";
  if (agent === "sonnet") return "Sonnet";
  if (agent === "deterministic") return "Determinista";
  return "Gemini";
}

function engineOf(agent) {
  if (agent === "gemini") return "gemini";
  if (agent === "opus" || agent === "sonnet") return "claude";
  return null;
}

// % estimado de la suscripción a partir de la calibración en ~/.ai-factory/config.json (quota)
function quotaPct(engine, usage, quotaCfg) {
  if (!engine || !usage) return null;
  const q = (quotaCfg && quotaCfg[engine]) || {};
  const units = engine === "claude" ? (typeof usage.costUsd === "number" ? usage.costUsd : 0) : Number(usage.totalTokens || 0);
  const cap = engine === "claude" ? q.weeklyUsd : q.weeklyTokens;
  if (!units || !cap) return null;
  return (units / cap) * 100;
}

function fmtPct(p) {
  if (p === null || p === undefined) return "";
  return p < 1 ? `~${p.toFixed(1)}%` : `~${Math.round(p)}%`;
}

function fmtDur(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

function ago(iso) {
  const t = Date.parse(iso || "");
  if (!t) return "";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return "ahora";
  if (s < 60) return `hace ${s}s`;
  if (s < 3600) return `hace ${Math.floor(s / 60)}m`;
  if (s < 172800) return `hace ${Math.floor(s / 3600)}h`;
  return `hace ${Math.floor(s / 86400)}d`;
}

const REFRESH_STUCK_MS = 15000;

const ACTIVITY_ICONS = {
  read: "📖",
  edit: "✏️",
  run: "▶",
  test: "🧪",
  commit: "📦",
  search: "🔎",
  say: "💬",
  phase: "🚀",
  ok: "✅",
  error: "❌",
  tool: "🔧",
};

const PIPELINE_NODES = [
  { id: "spec", label: "Spec + Plan", hint: "Entender la issue y dividirla en tareas" },
  { id: "build", label: "Build", hint: "Implementar las tareas con TDD" },
  { id: "verify", label: "Verify", hint: "Build y tests en código puro (0 tokens)" },
  { id: "audit", label: "Audit", hint: "Revisión cruzada de solo lectura" },
];

export default class FactoryMod extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.modalAlert = Boolean(_props?.modalAlert);
    this.modalLive = _props?.live || null;
    this.modalContext = _props?.modalAlert ? { folder: _props.folder || "", name: _props.name || "Proyecto", branch: _props.branch || "" } : null;
    this.promptText = "";
    this.inputFocused = false;
    this.input = InputState.new({
      value: "",
      placeholder: this.modalAlert ? "Escribe tu respuesta o indicación (opcional)…" : "¿Qué quieres construir o corregir?",
    });
    this.input.on("change", (_e, cx) => {
      this.promptText = this.input.value();
      cx.notify();
    });
    this.input.on("focus", (_e, cx) => {
      this.inputFocused = true;
      cx.notify();
    });
    this.input.on("blur", (_e, cx) => {
      this.inputFocused = false;
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => {
      if (this.modalAlert) this.modalReply?.(cx);
      else if (this.promptText.trim() && !this.live?.active) this.runMain(this.mainState().actions[0].id, cx);
    });

    this.cliPath = localStorage.getItem("factory.cliPath") || defaultCliPath();
    this.runnerPath = localStorage.getItem("factory.runnerPath") || defaultRunnerPath();
    this.launchTarget = localStorage.getItem("factory.launchTarget") || "tab"; // "tab" | "split"
    this.buildAll = localStorage.getItem("factory.buildAll") === "true";
    this.effort = localStorage.getItem("factory.effort") || "";
    this.showAdvanced = false;
    this.controlPending = "";
    this.previewKey = null; // null | "spec" | "plan" | "intent" | "qa"

    this.config = {
      preset: "pattern-a",
      phaseAgents: { ...PRESETS[0].agents },
      phaseEfforts: { discover: "medium", spec: "high", plan: "medium", "test-gen": "medium", build: "medium", qa: "medium", audit: "high" },
    };

    this.lastFolder = "";
    this.lastFingerprint = "";
    this.artifacts = { spec: null, plan: null, intent: null, qa: null };
    this.recentRuns = [];
    this.cwdRuns = [];
    this.live = null;
    this.quotaCfg = {};
    this.lastNotifiedRunId = localStorage.getItem("factory.lastNotifiedRun") || "";
    this.dismissedRunId = localStorage.getItem("factory.dismissedRun") || "";
    this.loading = false;
    this.refreshInFlight = 0;
    this.refreshId = 0;
    this.beat = { key: "", since: 0 };
    this.watchedRunId = "";
    this.autoRefresh = localStorage.getItem("factory.autoRefresh") !== "false";

    if (checking() || this.modalAlert) return;

    this.refreshAll(cx);
    cx.timer.every(3000, (cx) => {
      if (!this.autoRefresh) return;
      if (appWindow()?.visible === false) return;
      this.refreshAll(cx, { silent: true });
    });
  }

  refreshAll(cx, opts = {}) {
    const silent = Boolean(opts.silent);
    // Una lectura que no responde no puede congelar el panel: pasado el margen se empieza otra
    if (this.refreshInFlight && Date.now() - this.refreshInFlight < REFRESH_STUCK_MS) return;
    const refreshId = ++this.refreshId;
    const ctx = getActiveContext();
    const folderChanged = (ctx.folder || "") !== this.lastFolder;
    this.lastFolder = ctx.folder || "";
    this.refreshInFlight = Date.now();
    if (!silent || folderChanged) {
      this.loading = true;
      cx.notify();
    }

    cx.spawn(async (cx) => {
      try {
        const homeDir = home();
        const cfgPath = joinPath(homeDir, ".ai-factory", "config.json");
        const runsPath = joinPath(homeDir, ".ai-factory", "runs.jsonl");

        const [cfgRaw, runsRaw] = await Promise.all([
          readTextFile(cfgPath).catch(() => null),
          readTextFile(runsPath).catch(() => null),
        ]);

        let nextConfig = this.config;
        let nextQuota = this.quotaCfg || {};
        if (cfgRaw) {
          try {
            const parsed = JSON.parse(cfgRaw);
            nextConfig = {
              preset: parsed.preset || "pattern-a",
              phaseAgents: { ...PRESETS[0].agents, ...(parsed.phaseAgents || {}) },
              phaseEfforts: { ...this.config.phaseEfforts, ...(parsed.phaseEfforts || {}) },
            };
            nextQuota = parsed.quota || {};
          } catch {
            // Keep defaults
          }
        }

        let nextAllRuns = [];
        let nextRuns = [];
        if (runsRaw) {
          const lines = runsRaw.trim().split(/\r?\n/).filter(Boolean).slice(-120).reverse();
          for (const l of lines) {
            try {
              const obj = JSON.parse(l);
              nextAllRuns.push(obj);
              if (!ctx.folder || !obj.cwd || obj.cwd.toLowerCase() === ctx.folder.toLowerCase()) {
                nextRuns.push(obj);
              }
            } catch {
              // Skip bad line
            }
          }
          nextRuns = nextRuns.slice(0, 5);
        }

        let nextArtifacts = { spec: null, plan: null, intent: null, qa: null };
        let nextLive = null;
        if (ctx.folder) {
          const [spec, plan, intent, qa, liveRaw] = await Promise.all([
            ...ARTIFACT_FILES.map((a) =>
              readTextFile(joinPath(ctx.folder, "docs", "factory", a.file), { on: ctx.machine }).catch(() => null)
            ),
            readTextFile(joinPath(ctx.folder, "docs", "factory", ".factory-live.json"), { on: ctx.machine }).catch(() => null),
          ]);
          nextArtifacts = { spec, plan, intent, qa };
          if (liveRaw) {
            try {
              nextLive = JSON.parse(liveRaw);
            } catch {
              nextLive = null;
            }
          }
        }

        if (refreshId !== this.refreshId) return;

        const beatKey = `${ctx.folder}|${nextLive?.runId || ""}|${nextLive?.heartbeatAt || ""}`;
        if (beatKey !== this.beat.key) this.beat = { key: beatKey, since: ctx.machine ? Date.now() : 0 };
        nextLive = markInterrupted(nextLive, Date.now() - this.beat.since);
        if (nextLive?.active) this.watchedRunId = nextLive.runId;

        const fp = JSON.stringify([
          ctx.folder || "",
          nextConfig.preset,
          nextQuota,
          nextAllRuns.length,
          nextRuns.length,
          nextRuns[0]?.ts || "",
          nextArtifacts.spec?.length || 0,
          nextArtifacts.plan || "",
          nextArtifacts.intent?.length || 0,
          nextArtifacts.qa?.length || 0,
          nextLive?.updatedAt || "",
          nextLive?.active || false,
          nextLive?.activity?.length || 0,
        ]);

        const changed = fp !== this.lastFingerprint;
        this.lastFingerprint = fp;
        this.config = nextConfig;
        this.quotaCfg = nextQuota;
        this.cwdRuns = nextAllRuns;
        this.recentRuns = nextRuns;
        this.artifacts = nextArtifacts;
        this.live = nextLive;
        if (!nextLive?.active || (this.controlPending === "pause" && nextLive.pauseRequested) || (this.controlPending === "unpause" && !nextLive.pauseRequested)) {
          this.controlPending = "";
        }

        // Native notification + sound ONLY once for freshly finished/blocked runs (< 25s old)
        if (nextLive && !nextLive.active && nextLive.runId) {
          const seenList = Array.isArray(shared("factory.notifiedRunIds")) ? shared("factory.notifiedRunIds") : [];
          if (!NOTIFIED_RUNS.has(nextLive.runId) && !seenList.includes(nextLive.runId)) {
            NOTIFIED_RUNS.add(nextLive.runId);
            setShared("factory.notifiedRunIds", [...seenList.slice(-24), nextLive.runId]);
            const ageMs = Date.now() - Date.parse(nextLive.updatedAt || "");
            const isFresh =
              (nextLive.interrupted && nextLive.runId === this.watchedRunId) || (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 25000);
            if (isFresh) {
              const isBlocked = isLiveBlocked(nextLive);
              const isFailed = isLiveFailed(nextLive);
              if (isBlocked) {
                playSound("blocked");
                notify({
                  title: "⚠️ Factory bloqueada — necesita tu acción",
                  body: nextLive.blocker?.reason || "Revisa el motivo y responde o reintenta desde Factory.",
                  level: "warning",
                  action: { name: "mod.open", args: { name: "factory" } },
                });
                this.openBlockerModal(nextLive, ctx);
              } else if (isFailed) {
                playSound("blocked");
                notify({
                  title: `✕ Factory detenida (${nextLive.mode || "fase"})`,
                  body: nextLive.blocker?.reason || `Terminó con código ${nextLive.exitCode ?? 1}.`,
                  level: "error",
                  action: { name: "mod.open", args: { name: "factory" } },
                });
                this.openBlockerModal(nextLive, ctx);
              } else if (nextLive.status === "paused") {
                notify({
                  title: "Factory en pausa",
                  body: `Pulsa Continuar cuando quieras seguir en ${ctx.name}.`,
                  level: "info",
                  action: { name: "mod.open", args: { name: "factory" } },
                });
              } else if (nextLive.status === "done" || nextLive.exitCode === 0) {
                playSound("done");
                notify({
                  title: `✓ Factory completada (${nextLive.mode || "fase"})`,
                  body: nextLive.summary || `Listo en ${ctx.name}.`,
                  level: "success",
                  action: { name: "mod.open", args: { name: "factory" } },
                });
              }
            }
          }
        }
        if (changed || !silent || folderChanged) {
          this.loading = false;
          cx.notify();
        }
      } finally {
        if (refreshId === this.refreshId) this.refreshInFlight = 0;
        if (refreshId === this.refreshId && this.loading) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  selectPreset(presetId, cx) {
    const found = PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    this.config = {
      ...this.config,
      preset: found.id,
      phaseAgents: { ...found.agents },
    };
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        await exec("node", [this.cliPath, "preset", found.id], { timeout: 10000 });
        notify({ title: "AI Software Factory", body: `Patrón activo: ${found.short} (${found.hint})`, level: "info" });
      } catch (err) {
        notify({ title: "Error guardando patrón", body: String(err), level: "error" });
      }
      this.refreshAll(cx);
    });
  }

  initRepo(cx) {
    const ctx = getActiveContext();
    if (!ctx.folder) {
      notify({ title: "AI Software Factory", body: "Abre un Space con una carpeta de proyecto primero.", level: "warning" });
      return;
    }
    cx.spawn(async (cx) => {
      try {
        const res = await exec("node", [this.cliPath, "init"], { cwd: ctx.folder, on: ctx.machine, timeout: 15000 });
        if (res.code === 0) {
          notify({ title: "Factory inicializada", body: `docs/factory/ listo en ${ctx.name}`, level: "info" });
        } else {
          notify({ title: "Error en init", body: res.stderr || res.stdout || `Exit ${res.code}`, level: "error" });
        }
      } catch (err) {
        notify({ title: "Error en init", body: String(err), level: "error" });
      }
      this.refreshAll(cx);
    });
  }

  mainState() {
    const plan = parsePlanProgress(this.artifacts.plan);
    return mainActions({
      live: this.live,
      specReady: checkSpecStatus(this.artifacts.spec).ready,
      planTotal: plan.total,
      planPending: plan.pending,
      hasText: Boolean(this.promptText.trim()),
    });
  }

  runMain(id, cx) {
    if (id === "pause" || id === "unpause" || id === "stop") return this.sendControl(id, cx);
    if (id === "start" && !this.promptText.trim()) {
      notify({ title: "Describe la issue", body: "Escribe qué quieres construir o corregir y vuelve a pulsar.", level: "info" });
      this.input.focus();
      return;
    }
    if (this.live?.runId) {
      this.dismissedRunId = this.live.runId;
      localStorage.setItem("factory.dismissedRun", this.live.runId);
    }
    this.launchPhase("autopilot", cx, id === "resume" ? ["--resume"] : []);
  }

  // Pausa y parada van por el CLI: es quien sabe qué proceso tiene la carpeta.
  sendControl(id, cx) {
    if (this.controlPending) return;
    const ctx = getActiveContext();
    this.controlPending = id;
    cx.notify();
    cx.spawn(async (cx) => {
      let problem = "";
      try {
        const res = await exec("node", [this.cliPath, id === "unpause" ? "resume" : id], { cwd: ctx.folder, on: ctx.machine, timeout: 20000 });
        if (res.code !== 0) problem = res.stderr || res.stdout || `Código ${res.code}`;
      } catch (err) {
        problem = String(err);
      }
      if (problem) {
        this.controlPending = "";
        cx.notify();
        notify({ title: "No se pudo completar", body: problem.trim(), level: "error" });
      }
      this.refreshAll(cx, { silent: true });
    });
  }

  launchPhase(phase, cx, extraFlags = []) {
    const ctx = getActiveContext();
    if (!ctx.folder) {
      notify({ title: "AI Software Factory", body: "No hay carpeta activa en este Space.", level: "warning" });
      return;
    }

    if (this.live?.active) {
      notify({
        title: "Ya hay una factoría en marcha",
        body: `Detén '${this.live.mode}' o espera a que termine en esta carpeta, o usa un worktree para trabajar en paralelo.`,
        level: "warning",
      });
      return;
    }

    const resuming = extraFlags.includes("--resume");
    const note = this.promptText.trim();
    const specCheck = checkSpecStatus(this.artifacts.spec);
    if ((phase === "discover" || phase === "spec-plan" || phase === "spec") && !note && !this.artifacts.intent) {
      notify({ title: "Falta descripción", body: `Escribe una breve descripción en el campo superior para lanzar ${phase}.`, level: "warning" });
      this.input.focus();
      return;
    }
    if ((phase === "build" || phase === "build-pro" || phase === "audit") && !specCheck.ready) {
      notify({
        title: "Handoff bloqueado",
        body: `spec.md no está listo (${specCheck.warning}). Ejecuta primero '1. Spec + Plan' o usa 'Autopilot' con tu descripción.`,
        level: "warning",
      });
      return;
    }
    if (phase === "autopilot" && !resuming && !specCheck.ready && !note && !this.artifacts.intent) {
      notify({
        title: "Falta spec o descripción",
        body: "Escribe arriba la issue/requerimiento para que Autopilot haga Spec + Plan → Build → Verify → Audit.",
        level: "warning",
      });
      this.input.focus();
      return;
    }

    const cliArgs = [];
    if (this.effort) {
      cliArgs.push("--effort", this.effort);
    }
    cliArgs.push(phase);

    const configuredAgent = this.config.phaseAgents?.[phase === "spec-plan" ? "spec" : phase];
    if (configuredAgent && !["verify", "autopilot", "build-pro", "init"].includes(phase)) {
      cliArgs.push("--agent", configuredAgent);
    }
    if (phase === "build" && this.buildAll) {
      cliArgs.push("--all");
    }
    for (const fl of extraFlags) cliArgs.push(fl);
    if (note && !["verify", "init"].includes(phase)) {
      cliArgs.push(note);
    }

    const argv = ["node", this.runnerPath, ...cliArgs];
    const titleLabel = `Factory · ${phase}${configuredAgent && phase !== "autopilot" ? ` (${agentBadgeLabel(configuredAgent)})` : ""}`;

    const overlayId = props()?.overlay;
    if (overlayId) closeOverlay(overlayId);

    if (this.launchTarget === "split") {
      run("terminal.open", { argv, folder: ctx.folder, place: "right" });
    } else {
      run("tab.new", { name: titleLabel, folder: ctx.folder, argv });
    }

    notify({
      title: `Factory · ${phase}`,
      body: `Iniciado en ${ctx.name} (${this.launchTarget === "split" ? "split derecho" : "nueva pestaña"}). El terminal permanecerá abierto al terminar.`,
      level: "info",
    });

    if (note) {
      this.promptText = "";
      this.input.set_value("");
    }
    cx.notify();
  }

  openBlockerModal(live, ctx) {
    openOverlay({
      mod: "factory",
      kind: "dialog",
      modal: true,
      key: "factory-blocker-modal",
      width: 560,
      height: 360,
      props: {
        modalAlert: true,
        live,
        folder: ctx.folder || "",
        name: ctx.name || "Proyecto",
        branch: ctx.branch || "",
      },
    });
  }

  dockAsPane() {
    const overlayId = props()?.overlay;
    if (overlayId) closeOverlay(overlayId);
    run("pane.split", { direction: "right", mod: "factory" });
  }

  onKey(e, cx) {
    if (e.key === "escape") {
      if (this.previewKey) {
        this.previewKey = null;
        cx.notify();
        cx.stop_propagation();
        return;
      }
      const overlayId = props()?.overlay;
      if (overlayId) {
        closeOverlay(overlayId);
        cx.stop_propagation();
      }
    }
  }

  render(cx) {
    const t = theme();
    const ctx = getActiveContext();
    const isOverlay = Boolean(props()?.overlay);
    const isBare = Boolean(props()?.bare);
    const rootBg = isOverlay ? t.popover : isBare ? t.background : t.surface;
    const hasFactory = Boolean(this.artifacts.spec || this.artifacts.plan || this.artifacts.intent);
    const specCheck = checkSpecStatus(this.artifacts.spec);
    const planStats = parsePlanProgress(this.artifacts.plan);
    const agentsMap = this.config.phaseAgents || PRESETS[0].agents;

    const pillBtn = (id, text, active, action, accentColor = null) =>
      h_flex()
        .id(id)
        .h(26)
        .px(9)
        .items_center()
        .rounded(6)
        .border_1()
        .border_color(active ? (accentColor || t.accent) : t.border)
        .bg(active ? t.selected : t.raised)
        .text_size(11.5)
        .font_medium()
        .text_color(active ? t.foreground : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(action)
        .child(text);

    const actionCard = (id, title, subtitle, badge, primary, action) =>
      h_flex()
        .id(id)
        .w_full()
        .px(11)
        .py(6)
        .rounded(8)
        .border_1()
        .border_color(primary ? t.accent : t.border)
        .bg(primary ? t.selected : t.raised)
        .items_center()
        .justify_between()
        .gap(8)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(action)
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(title))
            .child(div().text_size(11).text_color(t.muted).truncate().child(subtitle))
        )
        .child(
          div()
            .px(7)
            .py(2)
            .rounded(999)
            .bg(primary ? t.solid : t.surface)
            .text_size(10.5)
            .font_semibold()
            .text_color(primary ? t.solid_foreground : t.foreground)
            .child(badge)
        );

    const main = this.mainState();
    const stale = isStaleRun(this.live);
    const controlHint = { pause: "Pidiendo la pausa…", unpause: "Quitando la pausa…", stop: "Deteniendo…" }[this.controlPending];
    const mainBtn = (a, primary) =>
      h_flex()
        .id(`main-${a.id}`)
        .h(34)
        .px(16)
        .items_center()
        .rounded(8)
        .border_1()
        .border_color(primary ? t.solid : t.border)
        .bg(primary ? t.solid : t.raised)
        .text_size(12.5)
        .font_semibold()
        .text_color(primary ? t.solid_foreground : t.foreground)
        .opacity(this.controlPending ? 0.5 : 1)
        .cursor_pointer()
        .on_click((_e, cx) => this.runMain(a.id, cx))
        .child(a.label);

    const sectionTitle = (text) =>
      div().pt(8).pb(4).text_size(10.5).font_semibold().text_color(t.dim).child(text.toUpperCase());

    // Centered Error / Blocker Modal Dialog
    if (this.modalAlert || props()?.modalAlert) {
      const mLive = this.modalLive || props()?.live || {};
      const mCtx = this.modalContext || { folder: props()?.folder || ctx.folder, name: props()?.name || ctx.name, branch: props()?.branch || ctx.branch };
      const isBlocked = isLiveBlocked(mLive);
      const retry = retryTarget(mLive);
      const phaseTarget = mLive.blocker?.phase || mLive.mode || "build";
      const reasonText =
        mLive.blocker?.reason ||
        (isBlocked ? "La factoría se detuvo esperando tu intervención." : `La fase '${phaseTarget}' terminó con error (código ${mLive.exitCode ?? 1}).`);
      const detailText = mLive.blocker?.detail || "";
      const overlayId = props()?.overlay;

      const dismissAndClose = () => {
        if (mLive.runId) localStorage.setItem("factory.dismissedRun", mLive.runId);
        if (overlayId) closeOverlay(overlayId);
      };

      const relaunchFromModal = (withReply, cx) => {
        if (withReply && !this.promptText.trim()) {
          notify({
            title: "Escribe tu indicación",
            body: "Escribe en el campo de texto qué debe hacer la factoría y vuelve a pulsar Responder.",
            level: "info",
          });
          this.input.focus();
          return;
        }
        if (mLive.runId) localStorage.setItem("factory.dismissedRun", mLive.runId);
        const note = withReply ? this.promptText.trim() : "";
        const cliArgs = [];
        if (this.effort) cliArgs.push("--effort", this.effort);
        cliArgs.push(retry.phase, ...retry.flags);
        if (retry.phase === "build" && this.buildAll) cliArgs.push("--all");
        if (note && !["verify", "init"].includes(retry.phase)) cliArgs.push(note);
        const argv = ["node", this.runnerPath, ...cliArgs];
        if (overlayId) closeOverlay(overlayId);
        if (mCtx.folder) {
          run("tab.new", { name: `Factory · ${retry.phase}`, folder: mCtx.folder, argv });
        } else {
          this.launchPhase(retry.phase, cx, retry.flags);
        }
      };

      this.modalReply = (cx) => relaunchFromModal(true, cx);

      return v_flex()
        .id("factory-blocker-modal")
        .track_focus(this.handle)
        .on_key_down((e, cx) => this.onKey(e, cx))
        .size_full()
        .bg(t.popover)
        .text_color(t.foreground)
        .p(16)
        .gap(10)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .pb(8)
            .border_b_1()
            .border_color(t.border)
            .child(
              v_flex()
                .gap(2)
                .child(
                  div()
                    .text_size(15)
                    .font_semibold()
                    .text_color(t.blocked)
                    .child(isBlocked ? `⚠️ Factory bloqueada en ${phaseTarget}` : `✕ Error en ${phaseTarget}`)
                )
                .child(
                  div()
                    .text_size(11.5)
                    .text_color(t.muted)
                    .child(`${mCtx.name}${mCtx.branch ? ` · ${mCtx.branch}` : ""}`)
                )
            )
            .child(pillBtn("modal-close-x", "Esc", false, () => dismissAndClose()))
        )
        .child(
          v_flex()
            .id("modal-body-scroll")
            .flex_1()
            .min_h(0)
            .overflow_y_scrollbar()
            .p(10)
            .rounded(8)
            .bg(t.raised)
            .border_1()
            .border_color(t.blocked)
            .gap(6)
            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).whitespace_normal().child(reasonText))
            .when(Boolean(detailText && detailText !== reasonText), (d) =>
              d.child(div().text_size(11.5).text_color(t.muted).whitespace_normal().child(detailText))
            )
        )
        .child(
          Input.new(this.input)
            .h(34)
            .px(10)
            .rounded(8)
            .border_1()
            .border_color(this.inputFocused ? t.accent : t.input)
            .bg(t.background)
            .text_size(12.5)
            .text_color(t.foreground)
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(6)
            .child(
              h_flex()
                .gap(6)
                .child(pillBtn("modal-retry", "↻ Reintentar", true, (_e, cx) => relaunchFromModal(false, cx), t.blocked))
                .child(pillBtn("modal-reply", "💬 Responder y reanudar", false, (_e, cx) => relaunchFromModal(true, cx)))
            )
            .child(
              h_flex()
                .gap(6)
                .child(
                  pillBtn("modal-open-panel", "Panel Factory", false, () => {
                    if (overlayId) closeOverlay(overlayId);
                    run("layout.show", { id: "panel" });
                    run("layout.select", { stack: "panel-body", child: "factory" });
                  })
                )
                .child(pillBtn("modal-dismiss", "Cerrar", false, () => dismissAndClose()))
            )
        );
    }

    // Artifact Markdown Preview mode
    if (this.previewKey) {
      const meta = ARTIFACT_FILES.find((a) => a.key === this.previewKey);
      const rawText = this.artifacts[this.previewKey] || "_Archivo vacío o aún no generado._";
      return v_flex()
        .id("factory-preview-root")
        .track_focus(this.handle)
        .on_key_down((e, cx) => this.onKey(e, cx))
        .size_full()
        .bg(rootBg)
        .text_color(t.foreground)
        .p(14)
        .gap(10)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(
              h_flex()
                .items_center()
                .gap(8)
                .child(pillBtn("back-btn", "← Volver", false, (_e, cx) => { this.previewKey = null; cx.notify(); }))
                .child(div().text_size(13.5).font_semibold().child(`docs/factory/${meta?.file || ""}`))
            )
            .child(pillBtn("preview-refresh", "↻", false, (_e, cx) => this.refreshAll(cx)))
        )
        .child(
          v_flex()
            .id("preview-scroll")
            .flex_1()
            .min_h(0)
            .overflow_y_scrollbar()
            .p(12)
            .rounded(8)
            .bg(t.background)
            .border_1()
            .border_color(t.border)
            .child(
              div()
                .text_size(12.5)
                .text_color(t.foreground)
                .child(TextView.markdown(`factory-md-${this.previewKey}`, rawText).selectable(true))
            )
        );
    }

    return v_flex()
      .id("factory-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .size_full()
      .bg(rootBg)
      .text_color(t.foreground)
      .p(14)
      .gap(6)
      // Header
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .gap(8)
          .pb(8)
          .border_b_1()
          .border_color(t.border)
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(2)
              .child(div().text_size(14.5).font_semibold().child("AI Software Factory"))
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(div().text_size(11.5).font_medium().text_color(t.accent).truncate().child(ctx.name))
                  .when(Boolean(ctx.branch), (el) =>
                    el.child(div().text_size(11).text_color(t.muted).truncate().child(`· ${ctx.branch}`))
                  )
              )
          )
          .child(
            h_flex()
              .gap(5)
              .items_center()
              .child(
                pillBtn(
                  "btn-live",
                  this.autoRefresh ? "● Live" : "○ Sin refrescar",
                  this.autoRefresh,
                  (_e, cx) => {
                    this.autoRefresh = !this.autoRefresh;
                    localStorage.setItem("factory.autoRefresh", String(this.autoRefresh));
                    if (this.autoRefresh) this.refreshAll(cx, { silent: true });
                    cx.notify();
                  },
                  t.working
                )
              )
              .child(pillBtn("btn-refresh", this.loading ? "…" : "↻", false, (_e, cx) => this.refreshAll(cx)))
              .when(isOverlay, (el) =>
                el
                  .child(pillBtn("btn-dock", "Anclar", false, () => this.dockAsPane()))
                  .child(pillBtn("btn-close", "Esc", false, () => closeOverlay(props().overlay)))
              )
          )
      )
      // Scrollable body
      .child(
        v_flex()
          .id("factory-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .gap(4)
          // 0. Blocker / Action Required Banner (when blocked or failed)
          .when(
            Boolean(
              this.live &&
                !this.live.active &&
                !stale &&
                (isLiveBlocked(this.live) || isLiveFailed(this.live)) &&
                this.dismissedRunId !== this.live.runId
            ),
            (el) => {
              const isBlocked = isLiveBlocked(this.live);
              const retry = retryTarget(this.live);
              const phaseTarget = this.live.blocker?.phase || this.live.mode || "build";
              const reasonText =
                this.live.blocker?.reason ||
                (isBlocked ? "La factoría se detuvo esperando tu intervención." : `La fase '${phaseTarget}' terminó con código ${this.live.exitCode}.`);
              const detailText = this.live.blocker?.detail || "";
              return el.child(
                v_flex()
                  .mb(6)
                  .p(10)
                  .rounded(8)
                  .bg(t.raised)
                  .border_1()
                  .border_color(t.blocked)
                  .gap(6)
                  .child(
                    h_flex()
                      .items_center()
                      .justify_between()
                      .gap(6)
                      .child(
                        div()
                          .text_size(12)
                          .font_semibold()
                          .text_color(t.blocked)
                          .child(isBlocked ? `⚠️ Bloqueado en ${phaseTarget}` : `✕ Error en ${phaseTarget}`)
                      )
                      .child(div().text_size(10).text_color(t.dim).child(ago(this.live.updatedAt)))
                  )
                  .child(div().text_size(11.5).font_medium().text_color(t.foreground).whitespace_normal().child(reasonText))
                  .when(Boolean(detailText && detailText !== reasonText), (d) =>
                    d.child(div().text_size(10.5).text_color(t.muted).whitespace_normal().child(detailText))
                  )
                  .child(
                    h_flex()
                      .pt(2)
                      .gap(6)
                      .flex_wrap()
                      .when(retry.phase !== "autopilot", (row) => row.child(
                        pillBtn(
                          "blocker-retry",
                          `↻ Reintentar ${retry.phase}`,
                          true,
                          (_e, cx) => {
                            this.dismissedRunId = this.live.runId;
                            localStorage.setItem("factory.dismissedRun", this.live.runId);
                            this.launchPhase(retry.phase, cx, retry.flags);
                          },
                          t.blocked
                        )
                      ))
                      .child(
                        pillBtn("blocker-dismiss", "Descartar", false, (_e, cx) => {
                          this.dismissedRunId = this.live.runId;
                          localStorage.setItem("factory.dismissedRun", this.live.runId);
                          cx.notify();
                        })
                      )
                  )
              );
            }
          )
          // 1. Issue y botón principal
          .child(sectionTitle("Issue"))
          .when(!this.live?.active, (el) => el.child(
            Input.new(this.input)
              .h(34)
              .px(10)
              .rounded(8)
              .border_1()
              .border_color(this.inputFocused ? t.accent : t.input)
              .bg(t.background)
              .text_size(12.5)
              .text_color(t.foreground)
          ))
          .child(
            h_flex()
              .pt(6)
              .gap(6)
              .items_center()
              .flex_wrap()
              .children(main.actions.map((a, i) => mainBtn(a, i === 0)))
              .child(div().text_size(11).text_color(t.muted).child(controlHint || main.hint))
          )
          .when(stale, (el) =>
            el.child(div().pt(4).text_size(10.5).text_color(t.dim).truncate().child(staleNotice(this.live, this.artifacts.spec)))
          )
          // 2b. Visual Pipeline + Live Human Activity Feed
          .when(hasFactory || Boolean(this.live), (el) => {
            // Los pasos y la actividad de una ejecución antigua confundirían con algo actual
            const liveNodes = (!stale && this.live?.nodes) || {};
            const liveAct = !stale && Array.isArray(this.live?.activity) ? this.live.activity.slice(-8).reverse() : [];
            const isActive = Boolean(this.live?.active);
            const cur = this.live?.current;

            const nodeState = (id) => {
              const n = liveNodes[id];
              // Cada tarea es un build: el paso no está hecho mientras queden otras
              if (id === "build" && n?.status === "done" && planStats.pending > 0) {
                return { status: "pending", agent: n.agent, sub: `${planStats.done}/${planStats.total} tareas` };
              }
              if (n && n.status) return n;
              if (id === "spec" && specCheck.ready) return { status: "done", agent: agentsMap.spec };
              if (id === "build" && planStats.total > 0 && planStats.pending === 0) return { status: "done", agent: agentsMap.build };
              return { status: "pending", agent: id === "verify" ? "deterministic" : agentsMap[id] };
            };

            return el
              .child(sectionTitle("Flujo en vivo"))
              .child(
                h_flex()
                  .gap(4)
                  .children(
                    PIPELINE_NODES.map((node, idx) => {
                      const st = nodeState(node.id);
                      const isRun = st.status === "running";
                      const isDone = st.status === "done";
                      const isBlocked = st.status === "blocked";
                      const isFail = st.status === "failed";
                      const icon = isRun ? "●" : isDone ? "✓" : isBlocked ? "⚠" : isFail ? "✕" : st.status === "stopped" ? "■" : "○";
                      const color = isRun ? t.working : isDone ? t.done : isBlocked || isFail ? t.blocked : t.dim;
                      const bColor = isRun ? t.working : isDone ? t.done : isBlocked || isFail ? t.blocked : t.border;
                      const sub = isRun
                        ? `${agentBadgeLabel(st.agent)}…`
                        : st.sub
                        ? st.sub
                        : st.durationSec
                        ? `${fmtDur(st.durationSec)}`
                        : node.id === "verify"
                        ? "0 tok"
                        : agentBadgeLabel(st.agent || agentsMap[node.id]);

                      return h_flex()
                        .id(`pipe-node-${node.id}`)
                        .flex_1()
                        .min_w(0)
                        .items_center()
                        .gap(4)
                        .child(
                          v_flex()
                            .flex_1()
                            .min_w(0)
                            .px(6)
                            .py(5)
                            .rounded(7)
                            .bg(isRun ? t.selected : t.raised)
                            .border_1()
                            .border_color(bColor)
                            .gap(2)
                            .child(
                              h_flex()
                                .items_center()
                                .gap(4)
                                .child(div().text_size(10.5).font_semibold().text_color(color).child(icon))
                                .child(div().text_size(11).font_semibold().text_color(t.foreground).truncate().child(node.label))
                            )
                            .child(div().text_size(10).text_color(isRun ? t.foreground : t.muted).truncate().child(sub))
                        )
                        .when(idx < PIPELINE_NODES.length - 1, (arrow) =>
                          arrow.child(div().text_size(10).text_color(t.dim).child("→"))
                        );
                    })
                  )
              )
              .when(liveAct.length > 0 || isActive, (feed) =>
                feed.child(
                  v_flex()
                    .mt(5)
                    .p(9)
                    .rounded(8)
                    .bg(t.background)
                    .border_1()
                    .border_color(isActive ? t.working : t.border)
                    .gap(5)
                    .child(
                      h_flex()
                        .items_center()
                        .justify_between()
                        .gap(6)
                        .child(
                          div()
                            .flex_1()
                            .min_w(0)
                            .text_size(11.5)
                            .font_semibold()
                            .text_color(isActive ? t.working : this.live?.exitCode === 0 ? t.done : isUserStop(this.live) ? t.muted : t.blocked)
                            .truncate()
                            .child(
                              isActive
                                ? `● ${cur ? `${cur.phase} (${agentBadgeLabel(cur.agent)}): ${cur.action}` : "Ejecutando factoría…"}`
                                : this.live?.exitCode === 0
                                ? "✓ Última ejecución completada"
                                : this.live?.status === "paused"
                                ? "En pausa"
                                : this.live?.status === "stopped"
                                ? "■ Detenida por ti"
                                : `✕ Detenida (código ${this.live?.exitCode ?? 1})`
                            )
                        )
                        .child(div().text_size(10).text_color(t.dim).child(ago(this.live?.updatedAt)))
                    )
                    .child(
                      v_flex()
                        .gap(3)
                        .children(
                          liveAct.map((ev, i) =>
                            h_flex()
                              .id(`live-act-${i}`)
                              .gap(6)
                              .items_center()
                              .child(div().text_size(11).child(ACTIVITY_ICONS[ev.kind] || "•"))
                              .child(
                                div()
                                  .flex_1()
                                  .min_w(0)
                                  .text_size(11)
                                  .text_color(i === 0 ? t.foreground : t.muted)
                                  .truncate()
                                  .child(ev.text)
                              )
                              .child(div().text_size(10).text_color(t.dim).child(ago(ev.ts)))
                          )
                        )
                    )
                )
              );
          })
          // 2. Artifacts status
          .child(sectionTitle("Documentos"))
          .child(
            hasFactory
              ? h_flex()
                  .gap(6)
                  .flex_wrap()
                  .children(
                    ARTIFACT_FILES.map((a) => {
                      const exists = Boolean(this.artifacts[a.key] && this.artifacts[a.key].trim());
                      let label = a.label;
                      if (a.key === "plan" && planStats.total > 0) {
                        label = `plan (${planStats.done}/${planStats.total})`;
                      } else if (a.key === "spec" && !specCheck.ready) {
                        label = `spec (${specCheck.warning})`;
                      }
                      return pillBtn(
                        `art-${a.key}`,
                        `${exists ? "✓ " : "○ "}${label}`,
                        a.key === "spec" && specCheck.ready,
                        (_e, cx) => {
                          this.previewKey = a.key;
                          cx.notify();
                        },
                        a.key === "spec" && !specCheck.ready ? t.blocked : t.working
                      );
                    })
                  )
              : h_flex()
                  .items_center()
                  .justify_between()
                  .p(9)
                  .rounded(8)
                  .bg(t.raised)
                  .border_1()
                  .border_color(t.border)
                  .child(div().text_size(11.5).text_color(t.muted).child("Sin docs/factory/ en este repositorio"))
                  .child(pillBtn("btn-init-repo", "Inicializar", true, (_e, cx) => this.initRepo(cx)))
          )
          .when(planStats.total > 0, (el) => {
            const pct = Math.round((planStats.done / planStats.total) * 100);
            const allDone = planStats.done === planStats.total;
            return el.child(
              v_flex()
                .mt(4)
                .p(8)
                .rounded(8)
                .bg(t.raised)
                .border_1()
                .border_color(allDone ? t.done : t.border)
                .gap(5)
                .child(
                  h_flex()
                    .items_center()
                    .justify_between()
                    .child(
                      div()
                        .text_size(11)
                        .font_semibold()
                        .text_color(allDone ? t.done : t.foreground)
                        .child(allDone ? `✓ Plan completado (${planStats.done}/${planStats.total})` : `Progreso del plan: ${planStats.done}/${planStats.total}`)
                    )
                    .child(div().text_size(11).font_medium().text_color(t.muted).child(`${pct}%`))
                )
                .child(
                  div()
                    .w_full()
                    .h(5)
                    .rounded(999)
                    .bg(t.background)
                    .overflow_hidden()
                    .child(
                      div()
                        .h_full()
                        .w(`${pct}%`)
                        .rounded(999)
                        .bg(allDone ? t.done : t.accent)
                    )
                )
                .when(Boolean(planStats.nextTask), (sub) =>
                  sub.child(
                    div()
                      .text_size(11)
                      .text_color(t.muted)
                      .truncate()
                      .child(`Siguiente: ${planStats.nextTask}`)
                  )
                )
            );
          })
          // 1. Preset selector
          .child(sectionTitle("Modelos"))
          .child(
            h_flex()
              .gap(6)
              .flex_wrap()
              .children(
                PRESETS.map((p) =>
                  pillBtn(`preset-${p.id}`, p.short, this.config.preset === p.id, (_e, cx) => this.selectPreset(p.id, cx))
                )
              )
          )
          .child(
            h_flex()
              .pt(4)
              .gap(6)
              .items_center()
              .justify_between()
              .child(
                div()
                  .text_size(11)
                  .text_color(t.muted)
                  .child(
                    `Spec: ${agentBadgeLabel(agentsMap.spec)} · Build: ${agentBadgeLabel(agentsMap.build)} · Audit: ${agentBadgeLabel(agentsMap.audit)}`
                  )
              )
              .child(
                h_flex()
                  .gap(4)
                  .children(
                    EFFORTS.map((ef) =>
                      pillBtn(`eff-${ef.id}`, ef.label, this.effort === ef.id, (_e, cx) => {
                        this.effort = this.effort === ef.id ? "" : ef.id;
                        localStorage.setItem("factory.effort", this.effort);
                        cx.notify();
                      })
                    )
                  )
              )
          )
          // Optional advanced phases toggle
          .child(
            h_flex()
              .pt(6)
              .child(
                pillBtn(
                  "toggle-adv",
                  this.showAdvanced ? "▾ Ocultar pasos sueltos" : "▸ Pasos sueltos (Spec, Build, Verify, Audit, QA…)",
                  false,
                  (_e, cx) => {
                    this.showAdvanced = !this.showAdvanced;
                    cx.notify();
                  }
                )
              )
          )
          .when(this.showAdvanced, (el) =>
            el
          .child(
            h_flex()
              .pt(10)
              .pb(5)
              .items_center()
              .justify_between()
              .child(div().text_size(10.5).font_semibold().text_color(t.dim).child("PASOS SUELTOS"))
              .child(
                h_flex()
                  .gap(4)
                  .child(
                    pillBtn("toggle-all", this.buildAll ? "Build: --all" : "Build: 1 tarea", this.buildAll, (_e, cx) => {
                      this.buildAll = !this.buildAll;
                      localStorage.setItem("factory.buildAll", String(this.buildAll));
                      cx.notify();
                    })
                  )
                  .child(
                    pillBtn("toggle-target", this.launchTarget === "tab" ? "En pestaña" : "Al lado", false, (_e, cx) => {
                      this.launchTarget = this.launchTarget === "tab" ? "split" : "tab";
                      localStorage.setItem("factory.launchTarget", this.launchTarget);
                      cx.notify();
                    })
                  )
              )
          )
          .child(
            v_flex()
              .gap(5)
              .child(
                actionCard(
                  "phase-spec-plan",
                  "1. Spec + Plan (1 pasada)",
                  "Genera spec.md con decisiones + plan.md atómico sin handoffs extra",
                  agentBadgeLabel(agentsMap.spec),
                  !specCheck.ready,
                  (_e, cx) => this.launchPhase("spec-plan", cx)
                )
              )
              .child(
                actionCard(
                  "phase-build",
                  `2. Build${this.buildAll ? " (todas las tareas)" : " (siguiente tarea)"}`,
                  "Valida handoff de spec.md antes de gastar tokens e implementa",
                  agentBadgeLabel(agentsMap.build),
                  specCheck.ready && planStats.pending > 0,
                  (_e, cx) => this.launchPhase("build", cx)
                )
              )
              .child(
                actionCard(
                  "phase-verify",
                  "✓ Gate Determinista (Verify)",
                  "Ejecuta build/tests del repo en código puro antes de auditar",
                  "0 tokens",
                  false,
                  (_e, cx) => this.launchPhase("verify", cx)
                )
              )
              .child(
                actionCard(
                  "phase-audit",
                  "3. Audit Cruzado (Solo Lectura)",
                  "Audita git diff contra spec.md sin permisos de escritura",
                  agentBadgeLabel(agentsMap.audit),
                  specCheck.ready && planStats.total > 0 && planStats.pending === 0,
                  (_e, cx) => this.launchPhase("audit", cx)
                )
              )
          )
            .child(
              h_flex()
                .pt(4)
                .gap(6)
                .flex_wrap()
                .child(pillBtn("adv-discover", `Discover (${agentBadgeLabel(agentsMap.discover)})`, false, (_e, cx) => this.launchPhase("discover", cx)))
                .child(pillBtn("adv-spec", `Solo Spec (${agentBadgeLabel(agentsMap.spec)})`, false, (_e, cx) => this.launchPhase("spec", cx)))
                .child(pillBtn("adv-plan", `Solo Plan (${agentBadgeLabel(agentsMap.plan)})`, false, (_e, cx) => this.launchPhase("plan", cx)))
                .child(pillBtn("adv-tests", `Tests TDD (${agentBadgeLabel(agentsMap["test-gen"])})`, false, (_e, cx) => this.launchPhase("test-gen", cx)))
                .child(pillBtn("adv-qa", `QA (${agentBadgeLabel(agentsMap.qa)})`, false, (_e, cx) => this.launchPhase("qa", cx)))
                .child(pillBtn("adv-build-pro", "Build Pro (Opus)", false, (_e, cx) => this.launchPhase("build-pro", cx)))
            )
          )
          // 5. Local observability (quota + runs.jsonl)
          .when(this.cwdRuns.length > 0 || this.recentRuns.length > 0, (el) => {
            const now = Date.now();
            const sumEngine = (eng, ms) =>
              this.cwdRuns
                .filter((r) => engineOf(r.agent) === eng && now - Date.parse(r.ts || "") <= ms)
                .reduce(
                  (acc, r) =>
                    acc + (eng === "claude" ? (typeof r.usage?.costUsd === "number" ? r.usage.costUsd : 0) : Number(r.usage?.totalTokens || 0)),
                  0
                );
            const claude7d = sumEngine("claude", 7 * 24 * 3600 * 1000);
            const claude5h = sumEngine("claude", 5 * 3600 * 1000);
            const gemini7d = sumEngine("gemini", 7 * 24 * 3600 * 1000);
            const qClaudeW = this.quotaCfg?.claude?.weeklyUsd;
            const qClaude5h = this.quotaCfg?.claude?.fiveHourUsd;
            const qGeminiW = this.quotaCfg?.gemini?.weeklyTokens;
            const claudePctStr = qClaudeW ? ` (~${((claude7d / qClaudeW) * 100).toFixed(1)}% sem)` : "";
            const claude5hStr = qClaude5h ? ` (~${((claude5h / qClaude5h) * 100).toFixed(1)}% 5h)` : "";
            const geminiPctStr = qGeminiW ? ` (~${((gemini7d / qGeminiW) * 100).toFixed(1)}% sem)` : "";

            return el
              .child(sectionTitle("Consumo y ejecuciones"))
              .child(
                v_flex()
                  .mb(4)
                  .p(8)
                  .rounded(8)
                  .bg(t.raised)
                  .border_1()
                  .border_color(t.border)
                  .gap(3)
                  .child(
                    h_flex()
                      .justify_between()
                      .child(div().text_size(11).text_color(t.foreground).child(`Claude (7d): $${claude7d.toFixed(2)} eq${claudePctStr}`))
                      .child(div().text_size(11).text_color(t.muted).child(`5h: $${claude5h.toFixed(2)}${claude5hStr}`))
                  )
                  .child(
                    h_flex()
                      .justify_between()
                      .child(div().text_size(11).text_color(t.foreground).child(`Gemini (7d): ${fmtTok(gemini7d) || "0"} tok${geminiPctStr}`))
                      .when(!qClaudeW && !qGeminiW, (tip) =>
                        tip.child(div().text_size(10).text_color(t.dim).child("Calibrar: factory quota calibrate claude <%>"))
                      )
                  )
              )
              .when(this.recentRuns.length > 0, (list) =>
                list.child(
                  v_flex()
                    .gap(4)
                    .children(
                      this.recentRuns.map((r, i) => {
                        const eng = engineOf(r.agent);
                        const p = quotaPct(eng, r.usage, this.quotaCfg);
                        const pctPart = p !== null ? ` (${fmtPct(p)})` : "";
                        return h_flex()
                          .id(`run-row-${i}`)
                          .px(9)
                          .py(5)
                          .rounded(6)
                          .bg(t.raised)
                          .justify_between()
                          .items_center()
                          .child(
                            div()
                              .text_size(11)
                              .text_color(t.foreground)
                              .child(`${r.phase} · ${r.agent}${r.effort && r.effort !== "-" ? ` (${r.effort})` : ""}`)
                          )
                          .child(
                            div()
                              .text_size(11)
                              .text_color(r.exitCode === 0 ? t.working : t.blocked)
                              .child(
                                `${r.usage?.totalTokens ? `${fmtTok(r.usage.totalTokens)} tok${pctPart} · ` : ""}${r.durationSec ?? 0}s · ${
                                  r.exitCode === 0 ? "OK" : r.blocked || r.exitCode === 2 ? "BLOQ" : `ERR ${r.exitCode}`
                                }`
                              )
                          );
                      })
                    )
                )
              );
          })
      );
  }
}
