# CLI Agent Flow — возможные направления развития

Документ фиксирует идеи функционала на будущее. Это **не** обязательства и не
финальный роадмап — это набор продуманных направлений, чтобы было от чего
отталкиваться при планировании версий после прототипа.

Многие идеи вдохновлены LangChain, но взяты как **паттерны**, а не как код.

---

## 0. Ключевая рамка

LangChain строит агента **изнутри**: модель + tools + память + ReAct-петля.

`CLI Agent Flow` оборачивает **уже готовых агентов** — у Codex / Claude Code /
OpenCode свой LLM-loop, свои tools, своя навигация по репозиторию.

> Следствие: большая часть примитивов LangChain на внутреннем уровне
> **избыточна**, но почти всё становится ценным на уровне **оркестрации**
> нескольких запусков.

Принцип отбора фич:

- **Брать** у LangChain идеи композиции, наблюдаемости и оценки.
- **Не трогать** то, что дублирует внутренности CLI (tool-calling, RAG по коду,
  абстракцию модели).

Это согласуется с центральным принципом проекта (раздел 21 основного дока):
*Workflow Runtime — центр системы, CLI-агенты — исполнители внутри него.*

---

## 1. Внешняя петля: retry-with-feedback и loop-until-green

**Что:** запустить агента → прогнать проверки (тесты / линт / typecheck) → если
красное, скормить агенту diff + вывод ошибок как контекст → перезапустить.
Повторять до зелёного или до лимита итераций.

**Почему ценно:** самая ощутимая польза для coding-агентов. Проверка
объективная — по реальному exit-коду тестов, а не по тексту модели.

**LangChain-аналог:** self-correction / agent loop.

**Опирается на:** validation-guards (раздел 11 дока) + Flow runtime.

**Эскиз идеи:**

```txt
loopUntil(
  run    = agent.run({ task }),
  check  = () => runTests(),            // exit code 0 == done
  repair = (ctx) => agent.run({
    task: `Тесты упали. Почини.\n\nОшибки:\n${ctx.lastCheckOutput}\n\nDiff:\n${ctx.git.diff()}`,
    sessionId: ctx.sessionId,           // продолжаем ту же сессию
  }),
  maxIterations = 3,
)
```

---

## 2. Композиционные комбинаторы Flow (вдохновлено LCEL)

**Что:** не только последовательные `.step()`, а полноценные комбинаторы:

- `parallel` / fan-out — N агентов на одну задачу одновременно;
- `fallback` — упал Codex → пробуем Claude Code;
- `branch` — маршрутизация по результату прошлого шага или по git-состоянию;
- `map` — агент на каждый пакет / файл;
- `loop` / `until` — внешняя петля из пункта 1.

**Почему ценно:** это субстрат, на котором строится почти всё остальное
(eval, retry-loop, multi-agent compare).

**LangChain-аналог:** LCEL / Runnable composition (`RunnableParallel`,
`RunnableBranch`, `.withFallbacks`, `.withRetry`).

---

## 3. Сравнение и оценка агентов (eval-harness)

**Что:** запустить одну задачу на нескольких агентах / моделях в изолированных
worktree → собрать diff'ы → оценить → выбрать лучший.

Способы оценки:

- прошли ли тесты;
- размер diff / число изменённых файлов;
- LLM-as-judge (ещё один агент проверяет результат).

Естественное продолжение — **регрессионный набор задач**: «проверь, что новая
версия Claude Code не деградировала на наших 20 типовых тасках».

**Почему ценно:** главный дифференциатор. Для CLI-агентов это никто нормально
не делает.

**LangChain-аналог:** LangSmith evaluations / datasets.

**Опирается на:** worktree-изоляцию (раздел 10) + git diff + recording.

**Эскиз идеи:**

```txt
compare({
  task: 'Добавь rate limiting в API',
  agents: [codex, claudeCode, opencode],
  isolation: 'worktree',
  score: [testsPass(), fewerChangedFiles(), judge(reviewerAgent)],
})
→ ранжированный список результатов с diff'ами и оценками
```

---

## 4. Трейсинг + бюджеты стоимости (аналог LangSmith)

**Что:** дерево трейсов `flow → step → run → tool-calls` с таймингами, токенами
и стоимостью. Плюс guardrail `maxCostUsd(...)`, прерывающий запуск при
превышении бюджета.

**Почему ценно / easy win:** OpenCode в событии `step_finish` уже отдаёт
`tokens` и `cost`, но текущий адаптер этот тип события **роняет**
(`parseChunk` возвращает `[]` для `step_finish`). Достаточно эмитить событие
`usage` / `cost` и агрегировать его.

**Конкретный первый шаг:**

1. Добавить семантическое событие `agent.usage` (tokens in/out, costUsd).
2. Извлекать его из `step_finish` в opencode-адаптере.
3. Агрегировать в `result` (`result.usage`) и в манифест recording.
4. Guardrail `maxCostUsd(n)` + `maxTokens(n)`.

**LangChain-аналог:** callbacks + LangSmith tracing / token usage.

---

## 5. Инъекция контекста и память между запусками

**Что:** полезный срез RAG/memory **без** перестройки того, что CLI уже умеет:

- обёртка над `--session` / `--continue` (OpenCode умеет нативно);
- «project memory» — файл, который рантайм поддерживает и подмешивает в каждый
  prompt (конвенции, прошлые решения);
- summary прошлого запуска как контекст для следующего шага.

**Граница:** **не** строить векторный стор для навигации по коду — агент сам
читает репозиторий. RAG оправдан только для **внешних** знаний (тикеты, доки),
не для исходников.

**LangChain-аналог:** memory + retrievers (но в сильно урезанном виде).

---

## 6. Human-in-the-loop

**Что:** approval-гейты между шагами; паттерн «покажи план → дай отредактировать
→ потом implement»; interrupt / resume.

**Опирается на:** Flow + уже существующие `run.write()` и `inputPolicy`
(раздел 14 дока: `disabled` | `manual` | `auto-approve`).

**LangChain-аналог:** human-in-the-loop / interrupts в LangGraph.

---

## 7. Structured output + repair (Zod)

**Что:** требовать JSON по схеме, валидировать через Zod, при ошибке —
repair-step (раздел 15 дока).

**Статус:** полезно, но **второстепенно**. У CLI нет гарантированного
machine-readable выхода; «искать JSON в выводе» хрупко. Для OpenCode частично
закрывается тем, что `text`-события уже чистые.

**LangChain-аналог:** output parsers / structured output.

---

## 8. Интеграция через MCP / ACP — в обе стороны

**Что:**

- **Экспонировать** run как инструмент / сервер, чтобы внешний оркестратор (или
  сам LangChain) вызывал CLI-агента как tool;
- **Подключать** MCP-серверы к агентам.

У OpenCode уже есть подкоманды `mcp` и `acp` (Agent Client Protocol) —
точки интеграции готовы.

**Почему ценно:** превращает библиотеку из «раннера» в узел экосистемы.

---

## 9. Чего НЕ делать (дублирует внутренности CLI)

- Свой tool-calling / ReAct-loop / разбор reasoning модели — это уже внутри
  агента.
- Векторный стор / эмбеддинги по исходникам как ядро — агент сам ходит по репо.
- Абстракцию «LLM / Chat model» — модель принадлежит CLI, напрямую не дёргается.

---

## 10. Сводная таблица: что брать у LangChain

| LangChain | Что брать (как идею) | Куда в проекте |
|---|---|---|
| LCEL / Runnable composition | комбинаторы parallel / branch / retry / fallback | Flow runtime (§2) |
| Callbacks + LangSmith | трейс-дерево, токены, стоимость, экспорт | observability (§4) |
| Evaluation / datasets | прогон набора задач + scoring + judge | eval-harness (§3) |
| Memory | session continuity + project memory | context injection (§5) |
| Output parsers | Zod + repair-step | structured output (§7) |
| Human-in-the-loop (LangGraph) | approval-гейты, interrupt/resume | §6 |

---

## 11. Приоритеты по leverage (если выбирать ближайшее)

Ранжировано по соотношению ценность / усилия / соответствие нише:

1. **Surface tokens/cost из `step_finish`** (§4) — почти бесплатно, открывает
   observability и cost-guards. Точка входа: opencode-адаптер уже видит эти
   события, надо лишь перестать их ронять.
2. **Внешняя петля retry-until-validation** (§1) — самая ощутимая польза для
   coding-агентов; опирается на guards + flow.
3. **Multi-agent compare / eval в worktree** (§3) — дифференциатор; естественно
   тянет за собой worktree-изоляцию из роадмапа.

Все три бьют в центральный принцип проекта (runtime — центр, CLI —
исполнители) и не пересекаются с тем, что агенты делают сами.

---

## 12. Связь с текущим роадмапом

Основной роадмап (раздел 18 дока: v0.1–v1.0) описывает **фундамент**: runner,
recording, replay, git, flow, adapters, guards, worktree, UI, semantic events.

Идеи этого документа — это **слой поверх фундамента**, который превращает
«раннер CLI-агентов» в «оркестратор и платформу оценки»:

```txt
Фундамент (роадмап v0.1–v1.0)
  └─ Flow combinators (§2)
       ├─ Retry/validate loop (§1)
       ├─ Multi-agent eval (§3)
       └─ Human-in-the-loop (§6)
  └─ Observability/cost (§4)
  └─ Context/memory (§5)
  └─ MCP/ACP interop (§8)
```
