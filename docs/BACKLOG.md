# Backlog de AI Software Factory

Ideas y mejoras futuras para ir convirtiendo en issues dentro del repositorio `jjuanx/ai-software-factory`.

---

## 1. Múltiples factorías en paralelo (Multi-Factory / Swarm por Worktrees)
- **Problema:** Hoy el panel y el flujo se centran en una sola ejecución activa a la vez sobre el proyecto enfocado.
- **Objetivo:** Poder lanzar 2 o más issues en paralelo en `git worktree` aislados (ej. `wt-1332` y `wt-1357` simultáneamente), con un resumen global en Herdr que liste todas las factorías activas (`running`, `done`, `blocked`), su progreso (`X/Y tareas`) y permita saltar con un clic al Space/pestaña de cualquiera de ellas.
- **Diseño sugerido:**
  - Registro ligero en `~/.ai-factory/active-runs.json` (por `runId` / `cwd` / `pid` / `branch`) además del `.factory-live.json` local de cada worktree.
  - Vista compacta "Factorías activas" en la cabecera del mod de Herdr cuando haya >1 worktree con `.factory-live.json` `active: true`.
  - Botón rápido en el mod para crear un worktree aislado (`factory worktree add`) y abrirlo en un nuevo Space de Herdr antes de lanzar `Autopilot`.

## 2. Sincronización automática de cuota semanal / 5h
- **Problema:** Ni `claude` ni `agy` exponen por API/CLI el porcentaje exacto restante de la suscripción (`5h` y `7d`), por lo que ahora se estima tras calibrar con `factory quota calibrate`.
- **Objetivo:** Facilitar la calibración desde la propia UI de Herdr (un mini botón "Calibrar %" sin abrir terminal) y explorar si `claude` / `agy` permiten consultar el estado de uso de forma no interactiva en futuras versiones.

## 3. Intervención humana en vivo ("Steer / Pausa") durante `Build`
- **Problema:** Cuando el agente está ejecutando `Build --all`, si el usuario ve en el feed en vivo que va por mal camino, hoy solo puede cortar con `Ctrl+C` en el terminal.
- **Objetivo:** Añadir un botón de "Pausar tras esta tarea" (flag `.factory-pause` comprobado entre tareas o rondas de Autopilot) y permitir añadir una nota de corrección antes de reanudar.

## 4. Notificaciones de escritorio al terminar o bloquearse una fase
- **Problema:** En ejecuciones largas (`Autopilot` 15–20 min), el usuario cambia de ventana.
- **Objetivo:** Disparar `herdr.notify` + `playSound("done" | "blocked")` desde el mod de Herdr cuando `.factory-live.json` pase de `active: true` a `active: false`.
