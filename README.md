# AI Software Factory

Orquestador multi-agente local (**Gemini AI Pro** + **Claude Code Sonnet / Opus**) con CLI e interfaz web de estudio (`http://localhost:4321`), compatible de forma nativa con **Windows 10/11** y **macOS / Linux**.

Diseñado para trabajar mediante **suscripciones OAuth** (sin consumir claves de API de pago por uso) siguiendo un pipeline quirúrgico de **7 fases TDD con soporte multi-motor en todas las fases** (por defecto **Patrón A**: *Opus en Spec & Audit*, *Gemini Neon en Build*):

1. **Discover** (`intent.md`) — Exploración inicial y preguntas críticas (`gemini` por defecto, configurable).
2. **Spec** (`spec.md`) — Arquitectura, contratos y criterios verificables (`opus` por defecto).
3. **Plan Atómico** (`plan.md`) — Tareas pequeñas `[ ]` numeradas (`gemini` / `sonnet` / `opus`).
4. **Tests TDD** — Generación de tests iniciales en rojo antes de implementar (`gemini` / `sonnet` / `opus`).
5. **Build Multi-Motor** — Implementación quirúrgica tarea por tarea (`gemini` por defecto, o `sonnet` / `opus`).
6. **QA Funcional** (`qa-report.md`) — Verificación end-to-end (`gemini` / `sonnet` / `opus`).
7. **Audit Final** — Auditoría independiente (solo lectura) de `git diff` contra `spec.md` (`opus` por defecto).

### Características extra para trabajo multi-proyecto
- **Ejecuciones persistentes en segundo plano:** cambiar de proyecto o recargar la pestaña **no detiene al agente**; el sidebar muestra un indicador en vivo y puedes reconectarte al stream en cualquier momento.
- **Git Worktrees aislados:** crea y elimina `git worktree` desde la barra superior (o `factory worktree add <nombre>`) para ejecutar tickets en paralelo. Desde el CLI la copia empieza limpia; con `--with-plan` hereda `intent.md`, `spec.md` y `plan.md`.
- **Auto-descubrimiento inteligente:** escanea `C:\PROYECTOS`, `~/Projects`, `~/Proyectos` (hasta 2 niveles de profundidad) y soporta la variable `FACTORY_PROJECT_ROOTS`.

---

## Requisitos previos

1. **Node.js 20+** ([nodejs.org](https://nodejs.org/))
2. **Git** ([git-scm.com](https://git-scm.com/))
3. Al menos uno (o ambos) de los CLIs autenticados por OAuth:
   - **Claude Code CLI** (`claude` — iniciar sesión una vez ejecutando `claude`)
   - **Antigravity CLI (`agy`)** o **Gemini CLI (`gemini`)**

---

## Instalación en Herdr (recomendado, 1 comando)

Instala el CLI en `~/.ai-factory`, el panel nativo de **AI Software Factory**, el botón **`[Factory]`** junto a `Files` y el atajo **`Ctrl+Shift+Y`** en cualquier equipo:

### Windows (PowerShell)
```powershell
git clone https://github.com/jjuanx/ai-software-factory.git "$HOME\.ai-factory"
powershell -ExecutionPolicy Bypass -File "$HOME\.ai-factory\install-herdr.ps1"
```

### macOS / Linux
```bash
git clone https://github.com/jjuanx/ai-software-factory.git ~/.ai-factory
bash ~/.ai-factory/install-herdr.sh
```

Tras instalar, abre **Herdr** y pulsa el botón **`[Factory]`** (arriba a la derecha, a la izquierda de `Files`) o **`Ctrl+Shift+Y`**.

### Calibrar estimación de cuota semanal / 5h (opcional)
```bash
factory quota calibrate claude 4 --5h 18
factory quota
```

---

## Instalación solo CLI / Interfaz Web en Windows (PowerShell nativo)

Abre **PowerShell** y ejecuta:

```powershell
git clone https://github.com/jjuanx/ai-software-factory.git "$HOME\.ai-factory"
powershell -ExecutionPolicy Bypass -File "$HOME\.ai-factory\install.ps1"
```

Una vez instalado, arranca la interfaz web desde cualquier terminal PowerShell o CMD:

```powershell
factory ui
```

Se abrirá automáticamente `http://localhost:4321` en tu navegador.

---

## Instalación en macOS / Linux

Abre tu terminal y ejecuta:

```bash
git clone https://github.com/jjuanx/ai-software-factory.git ~/.ai-factory
bash ~/.ai-factory/install.sh
```

Después lanza:

```bash
factory ui
```

---

## Uso rápido por CLI (opcional)

Además de la interfaz web, puedes usar `factory` en cualquier carpeta de proyecto:

```bash
factory init
factory discover "Sistema de suscripciones con Stripe"
factory spec "Webhooks firmados y tabla subscriptions"
factory plan --agent gemini --effort high
factory test-gen
factory build --agent sonnet --effort medium
factory build --agent gemini --effort high
factory qa --agent opus
factory audit
factory status
```

### Autopilot

```bash
factory autopilot "Añadir filtro por fecha al listado"   # issue nueva, de principio a fin
factory autopilot                                         # continúa la issue actual
factory autopilot --resume "Usa euros, no dólares"        # responde a un bloqueo y continúa
```

Encadena Spec + Plan → Build (un agente por tarea) → Verify → Audit. Si Verify o Audit encuentran problemas, los corrige y vuelve a comprobarlo (`--max-rounds`, 2 por defecto). Se detiene y te avisa solo si la spec necesita una decisión, una tarea se atasca dos veces o se agotan las correcciones. **Nunca hace push ni merge.**

- `factory pause` para al terminar el paso actual, `factory stop` corta ya y `factory resume ["nota"]` continúa. En el panel de Herdr son los botones **Pausar**, **Detener** y **Continuar**.
- Al empezar una issue nueva, la spec y el plan anteriores se guardan en `docs/factory/archive/`.
- Solo puede haber una ejecución por carpeta. Para trabajar en paralelo, usa `factory worktree add <nombre>`.
- El último dictamen queda en `docs/factory/audit-report.md`.

**Verify** ejecuta `npm run build` y `npm test` (o el equivalente en Cargo, Go y pytest). Para usar otros comandos, crea `docs/factory/verify.json`:

```json
{ "commands": ["npm run lint", "npm test -- --run"] }
```

**Límites de tiempo**, en minutos, en `~/.ai-factory/config.json` (0 = sin límite). Estos son los valores por defecto:

```json
{ "timeouts": { "idle": 15, "phase": 90, "verify": 30 } }
```

| Código de salida | Significado |
|---|---|
| 0 | Completado |
| 1 | Error |
| 2 | Bloqueada: necesita tu respuesta |
| 3 | Ya hay otra ejecución en la carpeta |
| 4 | En pausa |
| 130 | Detenida por ti |
| 124 | Un agente superó el límite de tiempo |

---

## Desarrollo

```bash
npm test   # usa agentes simulados: no consume cuota
```

---

## Actualizar a la última versión

Como se instala directamente en `~/.ai-factory` (`%USERPROFILE%\.ai-factory` en Windows):

```bash
cd ~/.ai-factory
git pull
```
