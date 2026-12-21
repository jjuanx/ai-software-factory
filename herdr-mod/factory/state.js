// Lógica del panel sin interfaz: qué significa el estado que escribe el CLI y qué acción toca.
// No importa nada de Herdr para poder probarla con `npm test`.

// El CLI escribe un latido cada 10 s. Sin latido, el proceso murió sin poder avisar
// (terminal cerrada, equipo apagado...) y el panel no debe seguir mostrándolo en marcha.
const HEARTBEAT_LOST_MS = 45000;

export function markInterrupted(live, unchangedMs) {
  if (!live || !live.active || !live.heartbeatAt) return live;
  const age = Date.now() - Date.parse(live.heartbeatAt);
  // unchangedMs evita falsos positivos si el reloj de otra máquina no coincide con el nuestro
  if (!(age > HEARTBEAT_LOST_MS) || unchangedMs < HEARTBEAT_LOST_MS) return live;
  const phase = live.current?.phase || live.mode || "build";
  const nodes = {};
  for (const [id, n] of Object.entries(live.nodes || {})) {
    nodes[id] = n?.status === "running" ? { ...n, status: "failed" } : n;
  }
  return {
    ...live,
    nodes,
    active: false,
    interrupted: true,
    status: "failed",
    exitCode: 1,
    current: null,
    blocker: { phase, reason: "La ejecución se interrumpió: el proceso ya no responde.", detail: "Puedes continuar; lo ya completado en plan.md se conserva." },
  };
}

export function isLiveBlocked(live) {
  return live?.status === "blocked" || live?.exitCode === 2;
}

// Pausada o detenida por la persona: no es un error ni hay que avisar como tal.
export function isUserStop(live) {
  return live?.status === "paused" || live?.status === "stopped";
}

export function isLiveFailed(live) {
  if (!live || live.active || isUserStop(live) || isLiveBlocked(live)) return false;
  return live.status === "failed" || (typeof live.exitCode === "number" && live.exitCode !== 0);
}

// Qué volver a lanzar tras un bloqueo: un autopilot continúa como autopilot, no como fase suelta.
export function retryTarget(live) {
  if (live?.mode === "autopilot") return { phase: "autopilot", flags: ["--resume"] };
  return { phase: live?.blocker?.phase || live?.mode || "build", flags: [] };
}

// Los botones del bloque principal. El primero es también lo que hace Intro.
// id: start (issue nueva) | resume (continuar la actual) | pause | unpause | stop
export function mainActions({ live, specReady, planTotal, planPending, hasText }) {
  if (live?.active) {
    const stop = { id: "stop", label: "Detener" };
    if (live.mode !== "autopilot") return { hint: `'${live.mode}' en marcha`, actions: [stop] };
    return live.pauseRequested
      ? { hint: "Se pausará al terminar este paso", actions: [{ id: "unpause", label: "Seguir sin pausa" }, stop] }
      : { hint: "Autopilot en marcha", actions: [{ id: "pause", label: "Pausar" }, stop] };
  }

  const start = { id: "start", label: "▶ Empezar issue" };
  const autopilotOpen = live?.mode === "autopilot" && live.status !== "done";
  const unfinished = autopilotOpen || planPending > 0 || (specReady && live?.mode !== "autopilot");
  if (unfinished) {
    const progress = planTotal ? ` · ${planTotal - planPending}/${planTotal} tareas` : "";
    if (!hasText) return { hint: `Issue a medias${progress}`, actions: [{ id: "resume", label: "▶ Continuar" }] };
    return {
      hint: isLiveBlocked(live) ? "Tu texto responde al bloqueo" : `Issue a medias${progress}`,
      actions: [
        { id: "resume", label: isLiveBlocked(live) ? "▶ Responder y continuar" : "▶ Continuar con esta nota" },
        { id: "start", label: "Empezar como issue nueva" },
      ],
    };
  }
  if (hasText && specReady) {
    return { hint: "La issue anterior está terminada", actions: [start, { id: "resume", label: "Pedir un cambio en la anterior" }] };
  }
  return { hint: hasText ? "" : "Describe la issue y pulsa Intro", actions: [start] };
}
