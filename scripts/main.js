const MODULE_ID = "t20-contador-efeito";
const FLAG = "duration";

/**
 * Dados guardados em flags["t20-contador-efeito"].duration:
 * @typedef {object} TrackedDuration
 * @property {number} remaining          Quantidade restante.
 * @property {number} total              Quantidade escolhida pelo mestre.
 * @property {"turn"|"round"} unit       Turnos do ator afetado ou rodadas do combate.
 * @property {string|null} combatId      Combate ativo quando o efeito foi aplicado.
 * @property {number|null} round         Rodada em que o efeito foi aplicado.
 * @property {string|null} combatantId   Combatente da vez quando o efeito foi aplicado.
 */

/* -------------------------------------------- */
/*  Configurações                               */
/* -------------------------------------------- */

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "enabled", {
    name: "T20CE.Settings.Enabled.Name",
    hint: "T20CE.Settings.Enabled.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "onlyInCombat", {
    name: "T20CE.Settings.OnlyInCombat.Name",
    hint: "T20CE.Settings.OnlyInCombat.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, "defaultUnit", {
    name: "T20CE.Settings.DefaultUnit.Name",
    hint: "T20CE.Settings.DefaultUnit.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      turn: "T20CE.Unit.turn.Name",
      round: "T20CE.Unit.round.Name"
    },
    default: "turn"
  });

  game.settings.register(MODULE_ID, "timing", {
    name: "T20CE.Settings.Timing.Name",
    hint: "T20CE.Settings.Timing.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      end: "T20CE.Settings.Timing.End",
      start: "T20CE.Settings.Timing.Start"
    },
    default: "end"
  });

  game.settings.register(MODULE_ID, "notify", {
    name: "T20CE.Settings.Notify.Name",
    hint: "T20CE.Settings.Notify.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      gm: "T20CE.Settings.Visibility.GM",
      all: "T20CE.Settings.Visibility.All",
      none: "T20CE.Settings.Visibility.None"
    },
    default: "gm"
  });

  game.settings.register(MODULE_ID, "tracker", {
    name: "T20CE.Settings.Tracker.Name",
    hint: "T20CE.Settings.Tracker.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      gm: "T20CE.Settings.Visibility.GM",
      all: "T20CE.Settings.Visibility.All",
      none: "T20CE.Settings.Visibility.None"
    },
    default: "gm",
    onChange: () => ui.combat?.render()
  });
});

Hooks.once("ready", () => {
  const module = game.modules.get(MODULE_ID);
  if (module) module.api = { configure: configureEffect, getDuration };
});

/* -------------------------------------------- */
/*  Utilidades                                  */
/* -------------------------------------------- */

/** Apenas um cliente (o mestre ativo) pergunta, conta e remove. */
function isResponsibleGM() {
  const activeGM = game.users.activeGM;
  return activeGM ? activeGM.isSelf : game.user.isGM;
}

/** @returns {TrackedDuration|undefined} */
function getDuration(effect) {
  const data = effect?.getFlag(MODULE_ID, FLAG);
  return data && Number.isFinite(data.remaining) ? data : undefined;
}

function escapeHTML(value) {
  const div = document.createElement("div");
  div.textContent = String(value ?? "");
  return div.innerHTML;
}

function unitLabel(unit, count) {
  const key = count === 1 ? "One" : "Many";
  return game.i18n.localize(`T20CE.Unit.${unit}.${key}`);
}

/** Combate em que o ator está (prioriza o combate em exibição). */
function combatForActor(actor) {
  const hasActor = (combat) => combat.combatants.some((c) => c.actor === actor);
  if (game.combat && hasActor(game.combat)) return game.combat;
  return game.combats.find(hasActor) ?? null;
}

function combatantFromState(combat, state) {
  if (!state) return null;
  if (state.combatantId) return combat.combatants.get(state.combatantId) ?? null;
  return combat.turns[state.turn] ?? null;
}

/** Fila serial: evita várias janelas ao mesmo tempo e contagens fora de ordem. */
function createQueue() {
  let chain = Promise.resolve();
  return (fn) => {
    chain = chain.then(fn).catch((err) => console.error(`${MODULE_ID} |`, err));
    return chain;
  };
}
const promptQueue = createQueue();
const tickQueue = createQueue();

/* -------------------------------------------- */
/*  Pergunta ao criar um efeito                 */
/* -------------------------------------------- */

Hooks.on("createActiveEffect", (effect, options) => {
  if (!isResponsibleGM()) return;
  if (!shouldPrompt(effect, options)) return;

  // Captura o momento do combate agora, antes de a janela ficar aberta.
  const actor = effect.parent;
  const combat = combatForActor(actor);
  const origin = {
    combatId: combat?.id ?? null,
    round: combat?.round ?? null,
    combatantId: combat?.combatant?.id ?? null
  };
  promptQueue(() => configureEffect(effect, { origin }));
});

function shouldPrompt(effect, options) {
  if (!game.settings.get(MODULE_ID, "enabled")) return false;
  if (options?.[MODULE_ID]?.skip) return false;

  const actor = effect.parent;
  if (actor?.documentName !== "Actor") return false;

  // Efeitos "ao usar" do T20 não são efeitos aplicados no ator.
  if (effect.system?.onuse) return false;

  // Efeitos filhos de condições (ex.: Atordoado -> Desprevenido) são removidos junto com o pai.
  if (effect.origin) {
    const origin = foundry.utils.fromUuidSync(effect.origin, { strict: false });
    if (origin?.documentName === "ActiveEffect" && origin.parent === actor) return false;
  }

  if (game.settings.get(MODULE_ID, "onlyInCombat") && !actor.inCombat) return false;
  return true;
}

/**
 * Abre a janela de duração de um efeito e grava o resultado.
 * Também pode ser chamada via game.modules.get("t20-contador-efeito").api.configure(effect).
 */
async function configureEffect(effect, { origin } = {}) {
  if (!game.user.isGM) return;
  const actor = effect?.parent;
  if (!actor?.effects?.has(effect.id)) return; // removido enquanto aguardava na fila

  const result = await promptDuration(effect);
  if (!actor.effects.has(effect.id)) return;

  if (!result || result.amount <= 0) {
    if (effect.getFlag(MODULE_ID, FLAG) !== undefined) await effect.unsetFlag(MODULE_ID, FLAG);
    return;
  }

  if (!origin) {
    const combat = combatForActor(actor);
    origin = {
      combatId: combat?.id ?? null,
      round: combat?.round ?? null,
      combatantId: combat?.combatant?.id ?? null
    };
  }

  /** @type {TrackedDuration} */
  const data = {
    remaining: result.amount,
    total: result.amount,
    unit: result.unit,
    ...origin
  };
  await effect.setFlag(MODULE_ID, FLAG, data);
}

/** Valor inicial: duração já gravada, duração nativa em turnos/rodadas ou 1. */
function initialValues(effect) {
  const current = getDuration(effect);
  if (current) return { amount: current.remaining, unit: current.unit };

  const native = effect.duration ?? {};
  const nativeUnit = { turns: "turn", rounds: "round" }[native.units];
  const nativeValue = Number(native.value ?? native.turns ?? native.rounds);
  if (nativeUnit && nativeValue > 0) return { amount: nativeValue, unit: nativeUnit };

  return { amount: 1, unit: game.settings.get(MODULE_ID, "defaultUnit") };
}

/** @returns {Promise<{amount:number, unit:"turn"|"round"}|null>} */
async function promptDuration(effect) {
  const { amount, unit } = initialValues(effect);
  const actorName = effect.parent?.token?.name ?? effect.parent?.name ?? "";
  const option = (value) =>
    `<option value="${value}" ${value === unit ? "selected" : ""}>${game.i18n.localize(`T20CE.Unit.${value}.Name`)}</option>`;

  const content = `
    <div class="t20ce-dialog">
      <div class="t20ce-dialog-effect">
        <img src="${escapeHTML(effect.img)}" alt="">
        <div>
          <strong>${escapeHTML(effect.name)}</strong>
          <span>${escapeHTML(actorName)}</span>
        </div>
      </div>
      <div class="form-group">
        <label>${game.i18n.localize("T20CE.Dialog.Duration")}</label>
        <div class="form-fields">
          <input type="number" name="amount" value="${amount}" min="0" step="1" autofocus>
          <select name="unit">${option("turn")}${option("round")}</select>
        </div>
      </div>
      <p class="hint">${game.i18n.localize(`T20CE.Dialog.Hint.${game.settings.get(MODULE_ID, "timing")}`)}</p>
    </div>`;

  return foundry.applications.api.DialogV2.wait({
    window: { title: "T20CE.Dialog.Title", icon: "fa-solid fa-hourglass-half" },
    position: { width: 380 },
    content,
    rejectClose: false,
    buttons: [
      {
        action: "apply",
        label: "T20CE.Dialog.Apply",
        icon: "fa-solid fa-check",
        default: true,
        callback: (event, button) => {
          const form = button.form.elements;
          const value = Math.floor(Number(form.amount.value));
          return { amount: Number.isFinite(value) ? value : 0, unit: form.unit.value === "round" ? "round" : "turn" };
        }
      },
      {
        action: "none",
        label: "T20CE.Dialog.NoDuration",
        icon: "fa-solid fa-infinity",
        callback: () => null
      }
    ]
  });
}

/* -------------------------------------------- */
/*  Contagem no combate                         */
/* -------------------------------------------- */

Hooks.on("combatTurnChange", (combat, prior, current) => {
  if (!isResponsibleGM()) return;
  tickQueue(() => onTurnChange(combat, prior, current));
});

async function onTurnChange(combat, prior, current) {
  if (!prior || !current) return;
  const roundAdvanced = current.round > prior.round;
  const forward = roundAdvanced || (current.round === prior.round && current.turn > prior.turn);
  if (!forward) return; // voltar o turno não devolve duração

  const timing = game.settings.get(MODULE_ID, "timing");

  // Turnos: conta para o ator cujo turno terminou (ou começou).
  const state = timing === "end" ? prior : current;
  const combatant = state.round > 0 ? combatantFromState(combat, state) : null;
  if (combatant?.actor) {
    await tickActor(combatant.actor, "turn", {
      combat,
      round: state.round,
      combatantId: combatant.id,
      skipCurrentTurn: timing === "end"
    });
  }

  // Rodadas: conta uma vez para cada ator no combate quando a rodada avança.
  if (roundAdvanced && prior.round > 0) {
    const actors = new Set(combat.combatants.map((c) => c.actor).filter(Boolean));
    for (const actor of actors) await tickActor(actor, "round", { combat });
  }
}

async function tickActor(actor, unit, { combat, round, combatantId, skipCurrentTurn = false }) {
  const updates = [];
  const expired = [];

  for (const effect of actor.effects) {
    const data = getDuration(effect);
    if (!data || data.unit !== unit) continue;

    // Aplicado durante o próprio turno do ator: o turno em que foi aplicado não conta.
    if (
      skipCurrentTurn &&
      data.combatId === combat.id &&
      data.round === round &&
      data.combatantId === combatantId
    ) continue;

    const remaining = data.remaining - 1;
    if (remaining <= 0) expired.push(effect);
    else updates.push({ _id: effect.id, [`flags.${MODULE_ID}.${FLAG}.remaining`]: remaining });
  }

  if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
  if (!expired.length) return;

  const ids = expired.map((e) => e.id).filter((id) => actor.effects.has(id));
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids, { [MODULE_ID]: { expired: true } });
  await notifyExpired(actor, expired);
}

async function notifyExpired(actor, effects) {
  const mode = game.settings.get(MODULE_ID, "notify");
  if (mode === "none") return;

  const name = actor.token?.name ?? actor.name;
  const items = effects
    .map((e) => `<li><img src="${escapeHTML(e.img)}" alt=""> ${escapeHTML(e.name)}</li>`)
    .join("");
  const content = `
    <div class="t20ce-chat">
      <h3><i class="fa-solid fa-hourglass-end"></i> ${game.i18n.format("T20CE.Chat.Expired", { name: escapeHTML(name) })}</h3>
      <ul>${items}</ul>
    </div>`;

  const data = { content, speaker: ChatMessage.getSpeaker({ actor }) };
  if (mode === "gm") data.whisper = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
  await ChatMessage.create(data);
}

/* -------------------------------------------- */
/*  Exibição no Combat Tracker                  */
/* -------------------------------------------- */

const rerenderTracker = foundry.utils.debounce(() => ui.combat?.render(), 100);

function touchesDuration(effect, changes) {
  if (changes) return foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) || "flags" in changes;
  return Boolean(getDuration(effect));
}

Hooks.on("createActiveEffect", (effect) => touchesDuration(effect) && rerenderTracker());
Hooks.on("updateActiveEffect", (effect, changes) => touchesDuration(effect, changes) && rerenderTracker());
Hooks.on("deleteActiveEffect", (effect) => touchesDuration(effect) && rerenderTracker());

Hooks.on("renderCombatTracker", (app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;

  const mode = game.settings.get(MODULE_ID, "tracker");
  if (mode === "none" || (mode === "gm" && !game.user.isGM)) return;

  const combat = app.viewed;
  if (!combat) return;

  for (const combatant of combat.combatants) {
    const actor = combatant.actor;
    if (!actor) continue;
    if (!game.user.isGM && !combatant.visible) continue;

    const tracked = actor.effects.filter((e) => getDuration(e));
    if (!tracked.length) continue;

    const li = root.querySelector(`[data-combatant-id="${combatant.id}"]`);
    if (!li) continue;
    li.querySelector(".t20ce-effects")?.remove();

    const wrap = document.createElement("div");
    wrap.className = "t20ce-effects";
    for (const effect of tracked) wrap.append(buildChip(effect));

    const target = li.querySelector(".token-name") ?? li;
    target.append(wrap);
  }
});

function buildChip(effect) {
  const { remaining, unit } = getDuration(effect);
  const chip = document.createElement("span");
  chip.className = "t20ce-chip";
  chip.dataset.tooltip = escapeHTML(`${effect.name}: ${remaining} ${unitLabel(unit, remaining)}`);

  const img = document.createElement("img");
  img.src = effect.img;
  img.alt = "";
  const count = document.createElement("span");
  count.textContent = `${remaining}${game.i18n.localize(`T20CE.Unit.${unit}.Abbr`)}`;
  chip.append(img, count);

  if (game.user.isGM) {
    chip.classList.add("t20ce-clickable");
    chip.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      promptQueue(() => configureEffect(effect));
    });
  }
  return chip;
}

/* -------------------------------------------- */
/*  Botão na ficha do efeito                    */
/* -------------------------------------------- */

Hooks.on("renderActiveEffectConfig", (app) => {
  if (!game.user.isGM) return;
  const effect = app.document;
  if (effect?.parent?.documentName !== "Actor") return;

  const header = app.window?.header;
  if (!header) return;

  let button = header.querySelector(".t20ce-header");
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "header-control icon fa-solid fa-hourglass-half t20ce-header";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      promptQueue(() => configureEffect(effect));
    });
    const close = header.querySelector('[data-action="close"]');
    header.insertBefore(button, close ?? null);
  }

  const data = getDuration(effect);
  const label = data
    ? game.i18n.format("T20CE.Header.Tracked", { remaining: data.remaining, unit: unitLabel(data.unit, data.remaining) })
    : game.i18n.localize("T20CE.Header.Configure");
  button.dataset.tooltip = escapeHTML(label);
  button.setAttribute("aria-label", label);
});
