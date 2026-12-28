const MODULE_ID = "t20-contador-efeito";
const FLAG = "duration";
const SUSTAIN_LIMIT_FLAG = "sustainLimit";
const CAST_FLAG = "castId";
const SOCKET = `module.${MODULE_ID}`;

/**
 * Dados guardados em flags["t20-contador-efeito"].duration:
 * @typedef {object} TrackedDuration
 * @property {number} remaining          Quantidade restante.
 * @property {number} total              Quantidade escolhida pelo mestre.
 * @property {"turn"|"round"} unit       Sempre "turn" (efeitos antigos podem ter "round": contam igual).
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

  game.settings.register(MODULE_ID, "sceneEndCleanup", {
    name: "T20CE.Settings.SceneEndCleanup.Name",
    hint: "T20CE.Settings.SceneEndCleanup.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "sceneEndKeepStatuses", {
    name: "T20CE.Settings.SceneEndKeep.Name",
    hint: "T20CE.Settings.SceneEndKeep.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "morto, inconsciente, sangrando, petrificado, doente, envenenado, fatigado, exausto, sobrecarregado, invisivel"
  });

  game.settings.register(MODULE_ID, "sustainEnabled", {
    name: "T20CE.Settings.SustainEnabled.Name",
    hint: "T20CE.Settings.SustainEnabled.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "sustainForbiddenDeities", {
    name: "T20CE.Settings.ForbiddenDeities.Name",
    hint: "T20CE.Settings.ForbiddenDeities.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "Megalokk"
  });
});

Hooks.once("ready", () => {
  const module = game.modules.get(MODULE_ID);
  if (module) {
    module.api = {
      configure: configureEffect,
      getDuration,
      requestSustain: (actor) => requestSustain(actor),
      setSustainLimit: (actor) => configureSustainLimit(actor)
    };
  }
  game.socket.on(SOCKET, onSocketMessage);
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

/** Rótulo da duração. Só existe "turno" (efeitos antigos em "rodadas" contam e aparecem como turnos). */
function unitLabel(count) {
  return game.i18n.localize(`T20CE.Unit.turn.${count === 1 ? "One" : "Many"}`);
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
/*  Pergunta antes de aplicar um efeito         */
/* -------------------------------------------- */

/**
 * O efeito só é aplicado depois que o mestre define a duração.
 * A criação original é cancelada; o mestre ativo abre a janela e cria o efeito já com a duração.
 * Fechar a janela (ou "Cancelar") não aplica o efeito.
 */

/** Opções de criação repassadas para a criação definitiva. */
const FORWARDED_OPTIONS = ["keepId", "toChat", "animate", "render", "renderSheet"];

/** Momento do combate em que o efeito foi aplicado (quem estava agindo). */
function combatOrigin(actor) {
  const combat = combatForActor(actor);
  const started = Boolean(combat && combat.round > 0);
  return {
    combatId: combat?.id ?? null,
    round: combat?.round ?? null,
    combatantId: started ? combat.combatant?.id ?? null : null
  };
}

Hooks.on("preCreateActiveEffect", (effect, data, options, userId) => {
  if (userId !== game.user.id) return;
  if (!shouldPrompt(effect, options)) return;
  if (!game.users.activeGM) return; // sem mestre conectado para perguntar: aplica direto

  const actor = effect.parent;
  const source = effect.toObject();
  delete source._stats;
  if (!options.keepId) delete source._id;

  const forwarded = {};
  for (const key of FORWARDED_OPTIONS) {
    const value = options[key];
    if (value !== undefined && typeof value !== "object" && typeof value !== "function") forwarded[key] = value;
  }

  const request = { actorUuid: actor.uuid, data: source, options: forwarded, origin: combatOrigin(actor) };
  if (isResponsibleGM()) requestApply(request);
  else {
    game.socket.emit(SOCKET, { action: "applyEffect", ...request });
    ui.notifications.info(game.i18n.format("T20CE.Dialog.WaitingGM", { name: source.name ?? "" }));
  }
  return false;
});

/** Pedidos com janela aberta ou na fila (evita perguntar duas vezes pelo mesmo efeito). */
const pendingApply = new Set();

function applyKey({ actorUuid, data }) {
  const statuses = [...(data.statuses ?? [])].sort().join(",");
  return `${actorUuid}|${data._id ?? ""}|${statuses || data.name}`;
}

function requestApply(request) {
  const key = applyKey(request);
  if (pendingApply.has(key)) return;
  pendingApply.add(key);
  promptQueue(async () => {
    try {
      await applyWithDuration(request);
    } finally {
      pendingApply.delete(key);
    }
  });
}

async function applyWithDuration({ actorUuid, data, options = {}, origin }) {
  const actor = await fromUuid(actorUuid);
  if (actor?.documentName !== "Actor") return;
  if (data._id && actor.effects.has(data._id)) return; // já aplicado (ex.: condição duplicada)

  const preview = new CONFIG.ActiveEffect.documentClass(foundry.utils.deepClone(data), { parent: actor });
  const result = await promptDuration(preview, { isNew: true });
  if (!result) return; // cancelado: o efeito não é aplicado
  if (data._id && actor.effects.has(data._id)) return;

  if (result.amount > 0) {
    /** @type {TrackedDuration} */
    const duration = { remaining: result.amount, total: result.amount, unit: result.unit, ...origin };
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.${FLAG}`, duration);
    // A contagem do módulo passa a valer: a duração própria em rodadas sai, para o sistema não
    // remover a condição antes (ou depois) do que o mestre informou. Fica a duração padrão das
    // condições do T20 (fim da cena).
    if (hasTimedDuration(data.duration)) {
      data.duration = { ...data.duration, value: null, units: "seconds", expiry: "sceneEnd" };
    }
  }

  await actor.createEmbeddedDocuments("ActiveEffect", [data], {
    ...options,
    keepId: Boolean(data._id),
    [MODULE_ID]: { skip: true }
  });
}

function shouldPrompt(effect, options) {
  if (!game.settings.get(MODULE_ID, "enabled")) return false;
  if (options?.[MODULE_ID]?.skip) return false;

  const actor = effect.parent;
  if (actor?.documentName !== "Actor") return false;

  // Efeitos "ao usar" do T20 não são efeitos aplicados no ator.
  if (effect.system?.onuse) return false;

  // Magias sustentadas acabam quando o conjurador deixa de sustentar, não por contagem.
  if (isSustainEffect(effect) || effect.duration?.expiry === "sustainEnd") return false;

  // Efeitos filhos de condições (ex.: Atordoado -> Desprevenido) são removidos junto com o pai.
  if (effect.origin) {
    const origin = foundry.utils.fromUuidSync(effect.origin, { strict: false });
    if (origin?.documentName === "ActiveEffect" && origin.parent === actor) return false;
  }

  // Toda condição (Abalado, Confuso, Alquebrado...), mesmo a que já vem com duração (ex.: aplicada
  // pelo card de uma magia). Os demais efeitos (efeitos de magias como Bênção, poderes, itens)
  // expiram pelo sistema.
  if (!isCondition(effect)) return false;

  if (game.settings.get(MODULE_ID, "onlyInCombat") && !actor.inCombat) return false;
  return true;
}

/**
 * Condição do sistema (Abalado, Confuso...): o mestre informa quantos turnos dura, mesmo que ela já
 * venha com duração própria (que vira o valor inicial da janela). Só a condição presa a uma magia
 * sustentada não pergunta: ela dura enquanto o conjurador sustentar.
 */
function isCondition(effect) {
  // CONFIG.statusEffects do T20 é um objeto indexado pelo id (no core do Foundry, uma lista)
  const config = CONFIG.statusEffects ?? {};
  const ids = new Set(Array.isArray(config) ? config.map((s) => s.id) : Object.keys(config));
  const condition = [...(effect.statuses ?? [])].some((id) => ids.has(id) && id !== "sustentando");
  return condition && storedDuration(effect).expiry !== "sustainEnd";
}

/** Duração própria em turnos/rodadas (ex.: condição aplicada pelo card de uma magia). */
function hasTimedDuration(duration) {
  return ["turns", "rounds"].includes(duration?.units) && Number(duration?.value) > 0;
}

/**
 * Duração gravada no efeito, não a preparada: o Tormenta20 (1.6.7, Foundry v14) preenche
 * `duration.value = 1` nos efeitos de "fim da cena" ao preparar os dados, o que faria toda condição
 * parecer ter uma duração numérica.
 */
function storedDuration(effect) {
  return effect._source?.duration ?? effect.duration ?? {};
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
  if (!result || !actor.effects.has(effect.id)) return; // janela fechada: nada muda

  if (result.amount <= 0) {
    if (effect.getFlag(MODULE_ID, FLAG) !== undefined) await effect.unsetFlag(MODULE_ID, FLAG);
    return;
  }

  // Ao alterar, mantém o momento original da aplicação; senão, usa o momento atual.
  if (!origin) {
    const current = getDuration(effect);
    origin = current
      ? { combatId: current.combatId ?? null, round: current.round ?? null, combatantId: current.combatantId ?? null }
      : combatOrigin(actor);
  }

  /** @type {TrackedDuration} */
  const data = {
    remaining: result.amount,
    total: result.amount,
    unit: result.unit,
    ...origin
  };
  const update = { [`flags.${MODULE_ID}.${FLAG}`]: data };
  const stored = storedDuration(effect);
  if (hasTimedDuration(stored)) update.duration = { ...stored, value: null, units: "seconds", expiry: "sceneEnd" };
  await effect.update(update);
}

/** Valor inicial: duração já gravada, duração nativa em turnos/rodadas (vira turnos) ou 1. */
function initialValues(effect) {
  const current = getDuration(effect);
  if (current) return { amount: current.remaining };

  const native = storedDuration(effect);
  const nativeValue = ["turns", "rounds"].includes(native.units) ? Number(native.value ?? native.turns ?? native.rounds) : NaN;
  if (nativeValue > 0) return { amount: nativeValue };

  return { amount: 1 };
}

/**
 * @param {ActiveEffect} effect
 * @param {{isNew?: boolean}} [options]  isNew: o efeito ainda não foi aplicado (mostra "Cancelar").
 * @returns {Promise<{amount:number, unit:"turn"}|null>}  null = janela fechada/cancelada.
 */
async function promptDuration(effect, { isNew = false } = {}) {
  const { amount } = initialValues(effect);
  const actorName = effect.parent?.token?.name ?? effect.parent?.name ?? "";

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
          <span class="t20ce-unit">${game.i18n.localize("T20CE.Unit.turn.Many")}</span>
        </div>
      </div>
      <p class="hint">${game.i18n.localize("T20CE.Dialog.Hint")}</p>
      ${isNew ? `<p class="hint">${game.i18n.localize("T20CE.Dialog.HintNew")}</p>` : ""}
    </div>`;

  const buttons = [
    {
      action: "apply",
      label: "T20CE.Dialog.Apply",
      icon: "fa-solid fa-check",
      default: true,
      callback: (event, button) => {
        const form = button.form.elements;
        const value = Math.floor(Number(form.amount.value));
        return { amount: Number.isFinite(value) ? value : 0, unit: "turn" };
      }
    },
    {
      action: "none",
      label: "T20CE.Dialog.NoDuration",
      icon: "fa-solid fa-infinity",
      callback: () => ({ amount: 0, unit: "turn" })
    }
  ];
  if (isNew) {
    buttons.push({ action: "cancel", label: "T20CE.Dialog.Cancel", icon: "fa-solid fa-xmark", callback: () => null });
  }

  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: "T20CE.Dialog.Title", icon: "fa-solid fa-hourglass-half" },
    position: { width: isNew ? 460 : 380 },
    content,
    rejectClose: false,
    buttons
  });
  return result ?? null;
}

/* -------------------------------------------- */
/*  Contagem no combate                         */
/* -------------------------------------------- */

Hooks.on("combatTurnChange", (combat, prior, current) => {
  if (!isResponsibleGM()) return;
  if (!isTurnAdvance(prior, current)) return; // voltar o turno não devolve duração
  tickQueue(async () => {
    await onTurnChange(combat, prior, current);
    await onSustainTurn(combat, prior, current);
  });
});

/** Só conta quando o combate realmente avança para outro combatente ou rodada. */
function isTurnAdvance(prior, current) {
  if (!prior || !current) return false;
  if (current.round > prior.round) return true;
  if (current.round < prior.round) return false;
  if (prior.combatantId && prior.combatantId === current.combatantId) return false; // só reordenou
  return current.turn > prior.turn;
}

/**
 * Um turno se completa quando todos os atores da cena agiram: a contagem anda quando a iniciativa
 * volta à posição de quem estava agindo quando o efeito foi aplicado. Ex.: A deixa B abalado por
 * 2 turnos; no próximo turno de A restam 1; no seguinte, o efeito acaba (antes de B agir de novo).
 */
async function onTurnChange(combat, prior, current) {
  const actors = new Set(combat.combatants.map((c) => c.actor).filter(Boolean));
  for (const actor of actors) await tickActor(actor, (data) => turnTicks(combat, data, prior, current));
}

/**
 * Quantos turnos se completaram para um efeito ao avançar de `prior` para `current`.
 * O turno se completa quando o combate entra de novo na posição de iniciativa de quem estava
 * agindo na aplicação (combatentes pulados, como derrotados, também contam ao serem passados).
 * Sem esse combatente (aplicado fora do combate ou ele saiu do combate), conta na virada da rodada.
 */
function turnTicks(combat, data, prior, current) {
  const slot = data.combatId === combat.id && data.combatantId
    ? combat.turns.findIndex((c) => c.id === data.combatantId)
    : -1;

  if (slot < 0) return prior.round > 0 ? Math.max(current.round - prior.round, 0) : 0;

  const appliedRound = Number(data.round) || 0;
  let ticks = 0;
  for (let round = prior.round; round <= current.round; round++) {
    const after = round === prior.round ? prior.turn ?? -1 : -1;
    const upTo = round === current.round ? current.turn ?? -1 : Infinity;
    if (round > appliedRound && slot > after && slot <= upTo) ticks++;
  }
  return ticks;
}

/** @param {(data: TrackedDuration) => number} ticksFor  Quanto descontar de cada efeito. */
async function tickActor(actor, ticksFor) {
  const updates = [];
  const expired = [];

  for (const effect of actor.effects) {
    const data = getDuration(effect);
    if (!data) continue;

    const ticks = ticksFor(data);
    if (!(ticks > 0)) continue;

    const remaining = data.remaining - ticks;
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
  const { remaining } = getDuration(effect);
  const chip = document.createElement("span");
  chip.className = "t20ce-chip";
  chip.dataset.tooltip = escapeHTML(`${effect.name}: ${remaining} ${unitLabel(remaining)}`);

  const img = document.createElement("img");
  img.src = effect.img;
  img.alt = "";
  const count = document.createElement("span");
  count.textContent = `${remaining}${game.i18n.localize("T20CE.Unit.turn.Abbr")}`;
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
      if (isSustainEffect(effect)) configureSustainLimit(effect.parent);
      else promptQueue(() => configureEffect(effect));
    });
    const close = header.querySelector('[data-action="close"]');
    header.insertBefore(button, close ?? null);
  }

  const data = getDuration(effect);
  const label = isSustainEffect(effect)
    ? game.i18n.format("T20CE.Header.SustainLimit", { limit: sustainLimit(effect.parent) })
    : data
    ? game.i18n.format("T20CE.Header.Tracked", { remaining: data.remaining, unit: unitLabel(data.remaining) })
    : game.i18n.localize("T20CE.Header.Configure");
  button.dataset.tooltip = escapeHTML(label);
  button.setAttribute("aria-label", label);
});


/* -------------------------------------------- */
/*  Magias sustentadas                          */
/* -------------------------------------------- */

/**
 * O sistema Tormenta20 cria a condição "Sustentando" no conjurador quando uma magia
 * sustentada é lançada, e remove os efeitos da magia (com origem nela) quando ela é removida.
 *
 * Regras aplicadas aqui:
 * - Sustentar custa sempre 1 PM por magia, no início de cada turno do conjurador.
 * - Só uma magia sustentada por vez (o mestre pode aumentar o limite de um ator com poderes
 *   que permitam mais). Lançar outra além do limite encerra a mais antiga.
 * - No início do turno o conjurador confirma; se recusar, a magia é encerrada.
 * - Se no início do turno ele estiver inconsciente/impedido de agir, sem PM ou for devoto
 *   de uma divindade que proíbe sustentar, a magia cai sem perguntar.
 */

const SUSTAIN_COST = 1;

/** Condições que impedem gastar a ação livre de sustentar. */
const SUSTAIN_BLOCKING_STATUSES = ["inconsciente", "morto", "atordoado", "pasmo", "petrificado"];

function isSustainEffect(effect) {
  return Boolean(effect?.statuses?.has("sustentando"));
}

/** Nome da magia: "Sustentando (Bola de Fogo)" -> "Bola de Fogo". */
function sustainedName(effect) {
  return effect.name.match(/\(([^)]*)\)\s*$/)?.[1] ?? effect.name;
}

/**
 * Uma magia pode ter vários efeitos sustentados (ex.: Orientação: bônus para aliados e
 * penalidade para inimigos). O sistema cria uma condição "Sustentando" para cada efeito,
 * mas todas pertencem ao mesmo lançamento. O lançamento é identificado pela mensagem da
 * magia no chat, que guarda a origem de todos os seus efeitos.
 */
function findCastMessage(effectId) {
  const suffix = `.ActiveEffect.${effectId}`;
  const messages = game.messages.contents;
  for (let i = messages.length - 1, seen = 0; i >= 0 && seen < 300; i--, seen++) {
    const list = messages[i].flags?.tormenta20?.effects;
    if (!Array.isArray(list)) continue;
    const found = list.flat(Infinity).some((e) => typeof e?.origin === "string" && e.origin.endsWith(suffix));
    if (found) return messages[i];
  }
  return null;
}

/** Chave do lançamento a que a condição "Sustentando" pertence. */
function castKey(effect) {
  return effect.getFlag(MODULE_ID, CAST_FLAG) ?? findCastMessage(effect.id)?.id ?? effect.id;
}

/**
 * Agrupa condições "Sustentando" por lançamento (cada grupo = uma magia sustentada).
 * @returns {{key:string, effects:ActiveEffect[], name:string, img:string, createdTime:number}[]}
 */
function groupSustained(effects) {
  const groups = new Map();
  for (const effect of effects) {
    const key = castKey(effect);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(effect);
  }
  return [...groups.entries()]
    .map(([key, list]) => ({
      key,
      effects: list,
      name: [...new Set(list.map(sustainedName))].join(" / "),
      img: list[0].img,
      createdTime: Math.min(...list.map((e) => e._stats?.createdTime ?? 0))
    }))
    .sort((a, b) => a.createdTime - b.createdTime);
}

/** Quantas magias sustentadas o ator pode manter ao mesmo tempo (padrão 1). */
function sustainLimit(actor) {
  const value = Math.floor(Number(actor?.getFlag(MODULE_ID, SUSTAIN_LIMIT_FLAG)));
  return Number.isFinite(value) && value >= 1 ? value : 1;
}

/** PM disponíveis (normais + temporários), ou null se o ator não usa PM. */
function availablePM(actor) {
  const pm = actor.system?.attributes?.pm;
  if (!pm || !Number.isFinite(Number(pm.value))) return null;
  return Number(pm.value) + (parseInt(pm.temp) || 0);
}

function normalize(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Divindade do ator que proíbe sustentar magias, se houver. */
function forbiddingDeity(actor) {
  const deity = normalize(actor.system?.detalhes?.divindade);
  if (!deity) return null;
  const forbidden = String(game.settings.get(MODULE_ID, "sustainForbiddenDeities") ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  return forbidden.find((name) => deity.includes(normalize(name))) ?? null;
}

/** Motivo pelo qual o ator não consegue sustentar agora, ou null. */
function sustainBlockReason(actor) {
  const status = SUSTAIN_BLOCKING_STATUSES.find((id) => actor.statuses?.has(id));
  if (status) {
    const config = CONFIG.statusEffects ?? {};
    const label = (Array.isArray(config) ? config.find((s) => s.id === status) : config[status])?.name ?? status;
    return game.i18n.format("T20CE.Sustain.Reason.Status", { status: game.i18n.localize(label) });
  }
  const deity = forbiddingDeity(actor);
  if (deity) return game.i18n.format("T20CE.Sustain.Reason.Deity", { deity });
  const pm = availablePM(actor);
  if (pm !== null && pm < SUSTAIN_COST) return game.i18n.localize("T20CE.Sustain.Reason.NoPM");
  return null;
}

/**
 * O sistema (1.6.7) só cria a condição "Sustentando" quando quem aplica o efeito da magia é o mestre
 * ativo. Se o jogador clica no efeito no chat, o alvo recebe o efeito, mas o conjurador fica sem a
 * condição: ninguém pergunta se ele continua sustentando, e a magia não acaba. O mestre ativo a cria.
 */

/** Conjurador e id da condição "Sustentando" a que o efeito de uma magia sustentada pertence. */
function sustainSource(effect) {
  if (storedDuration(effect).expiry !== "sustainEnd") return null;
  const match = /^(.+)\.ActiveEffect\.([a-zA-Z0-9]{16})$/.exec(effect.origin ?? "");
  return match ? { casterUuid: match[1], id: match[2] } : null;
}

/** Cria a condição "Sustentando" do efeito, se faltar. @returns {Promise<boolean>} se criou. */
async function ensureSustaining(effect) {
  const source = sustainSource(effect);
  if (!source || !effect.parent?.effects.has(effect.id)) return false; // removido enquanto aguardava
  const caster = foundry.utils.fromUuidSync(source.casterUuid, { strict: false });
  if (caster?.documentName !== "Actor" || caster.effects.has(source.id)) return false;
  const status = await CONFIG.ActiveEffect.documentClass.fromStatusEffect("sustentando");
  const data = status.toObject();
  data._id = source.id;
  data.name += ` (${effect.name})`;
  await caster.createEmbeddedDocuments("ActiveEffect", [data], { keepId: true });
  return true;
}

/** Efeitos de magias sustentadas pelo ator, em qualquer alvo, do mais antigo ao mais novo. */
function effectsSustainedBy(caster) {
  const targets = new Set(game.actors);
  for (const scene of game.scenes) {
    for (const token of scene.tokens) if (!token.actorLink && token.actor) targets.add(token.actor);
  }
  return [...targets]
    .flatMap((actor) => actor.effects.filter((e) => sustainSource(e)?.casterUuid === caster.uuid))
    .sort((a, b) => (a._stats?.createdTime ?? 0) - (b._stats?.createdTime ?? 0));
}

Hooks.on("createActiveEffect", (effect) => {
  if (!isResponsibleGM() || !sustainSource(effect)) return;
  if (!game.settings.get(MODULE_ID, "sustainEnabled")) return;
  if (effect.parent?.documentName !== "Actor") return;
  tickQueue(() => ensureSustaining(effect));
});

// Limite de magias sustentadas: ao lançar uma nova além do limite, a mais antiga é encerrada.
Hooks.on("createActiveEffect", (effect) => {
  if (!isResponsibleGM() || !isSustainEffect(effect)) return;
  if (!game.settings.get(MODULE_ID, "sustainEnabled")) return;
  const actor = effect.parent;
  if (actor?.documentName !== "Actor") return;
  tickQueue(() => onSustainCreated(actor, effect));
});

async function onSustainCreated(actor, newest) {
  if (!actor.effects.has(newest.id)) return;

  // Grava o lançamento na condição para agrupar os efeitos da mesma magia.
  const key = castKey(newest);
  if (newest.getFlag(MODULE_ID, CAST_FLAG) !== key) await newest.setFlag(MODULE_ID, CAST_FLAG, key);

  const groups = groupSustained(actor.effects.filter(isSustainEffect));
  const excess = groups.length - sustainLimit(actor);
  if (excess > 0) {
    const ended = groups.filter((g) => g.key !== key).slice(0, excess).flatMap((g) => g.effects);
    await endSustained(actor, ended, game.i18n.format("T20CE.Sustain.Reason.Replaced", { name: sustainedName(newest) }));
  }

  // Devotos que não podem sustentar: avisa já; a magia cai no início do próximo turno.
  const deity = forbiddingDeity(actor);
  if (deity) {
    ui.notifications.warn(
      game.i18n.format("T20CE.Sustain.DeityWarning", { name: actor.token?.name ?? actor.name, deity, spell: sustainedName(newest) })
    );
  }
}

/**
 * O mestre ativo detecta o início do turno do conjurador: é quando ele paga para sustentar, e é só
 * aí que a magia cai se ele não puder mais sustentar (inconsciente, sem PM...), nunca antes.
 * Turnos pulados pelo combate (ex.: combatente derrotado, com "pular derrotados") também contam
 * como o momento de pagar: sem isso, a magia de quem nunca volta a agir não cairia.
 */
async function onSustainTurn(combat, prior, current) {
  if (!game.settings.get(MODULE_ID, "sustainEnabled")) return;
  if (!current || current.round < 1) return;
  const actors = new Set(skippedCombatants(combat, prior, current).map((c) => c.actor));
  actors.add(combatantFromState(combat, current)?.actor);
  for (const actor of actors) {
    if (!actor) continue;
    // Efeitos que ficaram sem a condição (ex.: aplicados sem mestre conectado).
    for (const effect of effectsSustainedBy(actor)) await ensureSustaining(effect);
    // Pela fila: o limite de magias é aplicado antes da pergunta. Não espera a resposta da janela.
    tickQueue(() => {
      requestSustain(actor);
    });
  }
}

/** Combatentes cujo turno o combate passou sem parar (entre o turno anterior e o atual). */
function skippedCombatants(combat, prior, current) {
  if (!prior || prior.round < 1) return [];
  const skipped = [];
  for (let round = prior.round; round <= current.round; round++) {
    const after = round === prior.round ? prior.turn ?? -1 : -1;
    const before = round === current.round ? current.turn ?? -1 : Infinity;
    combat.turns.forEach((combatant, slot) => {
      if (slot > after && slot < before) skipped.push(combatant);
    });
  }
  return skipped;
}

/** Quem responde: o jogador do personagem, outro dono ativo ou o mestre. */
function sustainResponder(actor) {
  const owners = game.users.filter((u) => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
  const baseId = actor.token?.actorLink === false ? null : actor.id;
  return owners.find((u) => baseId && u.character?.id === baseId) ?? owners[0] ?? game.users.activeGM ?? game.user;
}

async function requestSustain(actor) {
  if (!actor) return;
  const effects = actor.effects.filter(isSustainEffect);
  if (!effects.length) return;

  // Sem condições de sustentar: a magia cai sem perguntar.
  const reason = sustainBlockReason(actor);
  if (reason) return endSustained(actor, effects, reason);

  const user = sustainResponder(actor);
  if (user.isSelf) return runSustainPrompt(actor);
  game.socket.emit(SOCKET, { action: "sustain", userId: user.id, actorUuid: actor.uuid });
}

async function onSocketMessage(message) {
  if (message?.action === "applyEffect") {
    if (isResponsibleGM() && message.actorUuid && message.data) requestApply(message);
    return;
  }
  if (message?.action !== "sustain" || message.userId !== game.user.id) return;
  const actor = await fromUuid(message.actorUuid);
  if (actor) runSustainPrompt(actor);
}

const pendingSustain = new Set();

async function runSustainPrompt(actor) {
  if (pendingSustain.has(actor.uuid)) return; // já há uma janela aberta para este conjurador
  pendingSustain.add(actor.uuid);
  try {
    let keep;
    let effects;
    let cost;
    while (true) {
      effects = actor.effects.filter(isSustainEffect);
      if (!effects.length) return;
      const chosen = await promptSustain(actor, effects);
      effects = actor.effects.filter(isSustainEffect); // pode ter mudado com a janela aberta
      const keptGroups = groupSustained(effects).filter((g) => chosen.has(g.key));
      keep = keptGroups.flatMap((g) => g.effects);
      cost = keptGroups.length * SUSTAIN_COST; // 1 PM por magia, não por efeito
      const pm = availablePM(actor);
      if (pm === null || cost <= pm) break;
      ui.notifications.warn(game.i18n.format("T20CE.Sustain.NotEnoughPM", { cost, pm }));
    }

    const ended = effects.filter((e) => !keep.includes(e));
    if (ended.length) await deleteSustained(actor, ended);
    if (cost > 0 && availablePM(actor) !== null) await actor.spendMana(cost, 0, false);
    await sustainChatMessage(actor, { kept: keep, ended, cost });
  } finally {
    pendingSustain.delete(actor.uuid);
  }
}

async function deleteSustained(actor, effects) {
  const ids = effects.map((e) => e.id).filter((id) => actor.effects.has(id));
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids, { [MODULE_ID]: { sustainEnd: true } });
}

async function endSustained(actor, effects, reason) {
  if (!effects.length) return;
  await deleteSustained(actor, effects);
  await sustainChatMessage(actor, { kept: [], ended: effects, cost: 0, reason });
}

/** @returns {Promise<Set<string>>} lançamentos mantidos (vazio = recusou). */
async function promptSustain(actor, effects) {
  const name = actor.token?.name ?? actor.name;
  const pm = availablePM(actor);
  const limit = sustainLimit(actor);
  const rows = groupSustained(effects)
    .map(
      (g) => `
      <li>
        <label>
          <input type="checkbox" name="keep" value="${escapeHTML(g.key)}" checked>
          <img src="${escapeHTML(g.img)}" alt="">
          <span class="t20ce-sustain-name">${escapeHTML(g.name)}</span>
          <span class="t20ce-sustain-cost">${SUSTAIN_COST} PM</span>
        </label>
      </li>`
    )
    .join("");

  const content = `
    <div class="t20ce-sustain">
      <p>${game.i18n.format("T20CE.Sustain.Question", { name: escapeHTML(name) })}</p>
      ${pm === null ? "" : `<p class="t20ce-sustain-pm">${game.i18n.format("T20CE.Sustain.Available", { pm })}</p>`}
      <ul class="t20ce-sustain-list">${rows}</ul>
      <p class="hint">${game.i18n.format("T20CE.Sustain.Hint", { cost: SUSTAIN_COST, limit })}</p>
    </div>`;

  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: "T20CE.Sustain.Title", icon: "fa-solid fa-hand-sparkles" },
    position: { width: 400 },
    modal: true,
    content,
    rejectClose: false,
    buttons: [
      {
        action: "sustain",
        label: "T20CE.Sustain.Confirm",
        icon: "fa-solid fa-check",
        default: true,
        callback: (event, button) =>
          [...button.form.querySelectorAll('input[name="keep"]:checked')].map((input) => input.value)
      },
      {
        action: "end",
        label: "T20CE.Sustain.EndAll",
        icon: "fa-solid fa-xmark",
        callback: () => []
      }
    ]
  });
  return new Set(Array.isArray(result) ? result : []); // fechar a janela = recusar
}

async function sustainChatMessage(actor, { kept, ended, cost, reason }) {
  const line = (g, cls, icon) =>
    `<li class="${cls}"><i class="fa-solid ${icon}"></i> <img src="${escapeHTML(g.img)}" alt=""> ${escapeHTML(g.name)}</li>`;
  const content = `
    <div class="t20ce-chat t20ce-sustain-chat">
      <h3><i class="fa-solid fa-hand-sparkles"></i> ${game.i18n.localize("T20CE.Sustain.Title")}</h3>
      ${reason ? `<p class="t20ce-sustain-reason">${escapeHTML(reason)}</p>` : ""}
      <ul>
        ${groupSustained(kept).map((g) => line(g, "kept", "fa-check")).join("")}
        ${groupSustained(ended).map((g) => line(g, "ended", "fa-xmark")).join("")}
      </ul>
      ${cost > 0 ? `<p>${game.i18n.format("T20CE.Sustain.Spent", { cost })}</p>` : ""}
    </div>`;
  await ChatMessage.create({ content, speaker: ChatMessage.getSpeaker({ actor }) });
}

/** Mestre define quantas magias sustentadas um ator pode manter ao mesmo tempo. */
async function configureSustainLimit(actor) {
  if (!game.user.isGM || actor?.documentName !== "Actor") return;
  const content = `
    <div class="t20ce-dialog">
      <div class="form-group">
        <label>${game.i18n.format("T20CE.Sustain.LimitLabel", { name: escapeHTML(actor.token?.name ?? actor.name) })}</label>
        <div class="form-fields">
          <input type="number" name="limit" value="${sustainLimit(actor)}" min="1" step="1" autofocus>
        </div>
      </div>
      <p class="hint">${game.i18n.localize("T20CE.Sustain.LimitHint")}</p>
    </div>`;
  const limit = await foundry.applications.api.DialogV2.wait({
    window: { title: "T20CE.Sustain.LimitTitle", icon: "fa-solid fa-hand-sparkles" },
    position: { width: 380 },
    content,
    rejectClose: false,
    buttons: [
      {
        action: "save",
        label: "T20CE.Dialog.Apply",
        icon: "fa-solid fa-check",
        default: true,
        callback: (event, button) => Math.floor(Number(button.form.elements.limit.value))
      }
    ]
  });
  if (!Number.isFinite(limit) || limit < 1) return;
  if (limit === 1) await actor.unsetFlag(MODULE_ID, SUSTAIN_LIMIT_FLAG);
  else await actor.setFlag(MODULE_ID, SUSTAIN_LIMIT_FLAG, limit);
}

// Botão no cabeçalho da ficha do ator (apenas mestre) para ajustar o limite.
function limitTooltip(actor) {
  return game.i18n.format("T20CE.Header.SustainLimit", { limit: sustainLimit(actor) });
}

/** O botão só aparece em fichas que conjuram: com magias, sustentando algo ou com limite alterado. */
function showsSustainButton(actor) {
  if (!game.user.isGM || !game.settings.get(MODULE_ID, "sustainEnabled")) return false;
  if (actor?.documentName !== "Actor") return false;
  return (
    actor.items.some((item) => item.type === "magia") ||
    actor.effects.some(isSustainEffect) ||
    actor.getFlag(MODULE_ID, SUSTAIN_LIMIT_FLAG) !== undefined
  );
}

Hooks.on("renderActorSheetV2", (app) => {
  const actor = app.document;
  const header = app.window?.header;
  if (!actor || !header) return;
  let button = header.querySelector(".t20ce-limit");
  if (!showsSustainButton(actor)) {
    button?.remove();
    return;
  }
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "header-control icon fa-solid fa-hand-sparkles t20ce-limit";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      configureSustainLimit(actor);
    });
    header.insertBefore(button, header.querySelector('[data-action="close"]') ?? null);
  }
  const label = limitTooltip(actor);
  button.dataset.tooltip = escapeHTML(label);
  button.setAttribute("aria-label", label);
});

// Fichas antigas (Application V1).
Hooks.on("renderActorSheet", (app, html) => {
  const element = (html instanceof HTMLElement ? html : html?.[0])?.closest(".app");
  const header = element?.querySelector(".window-header");
  const actor = app.actor ?? app.document;
  if (!header) return;
  if (!showsSustainButton(actor)) {
    header.querySelector(".t20ce-limit")?.remove();
    return;
  }
  if (header.querySelector(".t20ce-limit")) return;
  const link = document.createElement("a");
  link.className = "header-button t20ce-limit";
  link.innerHTML = '<i class="fa-solid fa-hand-sparkles"></i>';
  link.dataset.tooltip = escapeHTML(limitTooltip(actor));
  link.addEventListener("click", (event) => {
    event.preventDefault();
    configureSustainLimit(actor);
  });
  header.insertBefore(link, header.querySelector(".close") ?? null);
});

// Substitui a mensagem "Sustentar Efeitos" do sistema para não perguntar duas vezes.
Hooks.on("preCreateChatMessage", (message) => {
  if (!game.settings.get(MODULE_ID, "sustainEnabled")) return;
  if (message.getFlag("tormenta20", "sustain")) return false;
});

// O sistema só remove os efeitos da magia em atores do diretório; aqui cobrimos tokens não vinculados.
Hooks.on("deleteActiveEffect", (effect) => {
  if (!isResponsibleGM() || !isSustainEffect(effect)) return;
  if (effect.parent?.documentName !== "Actor") return;
  const uuid = effect.uuid;
  for (const scene of game.scenes) {
    for (const token of scene.tokens) {
      if (token.actorLink || !token.actor) continue;
      const ids = token.actor.effects.filter((e) => e.origin === uuid).map((e) => e.id);
      if (ids.length) token.actor.deleteEmbeddedDocuments("ActiveEffect", ids).catch(() => {});
    }
  }
});

/* -------------------------------------------- */
/*  Fim da cena                                 */
/* -------------------------------------------- */

/**
 * O "Encerrar Cena" do sistema só remove efeitos com evento de expiração de cena/combate.
 * Ao fim da cena, este módulo remove também:
 * - efeitos com contagem de turnos/rodadas deste módulo (não fazem sentido fora do combate);
 * - condições aplicadas sem duração (Caído, Abalado...), exceto as da lista de condições mantidas.
 *
 * Gatilhos: a mensagem "Cena Encerrada" do sistema e o fim do combate (sem cena segmentada,
 * terminar o combate é terminar a cena).
 */

/** Atores de combates encerrados com cena segmentada: limpos quando a cena acabar. */
const pendingSceneActors = new Set();

function isSegmentedScene() {
  try {
    return Number(game.settings.get("tormenta20", "segmentedScene")?.max) > 0;
  } catch {
    return false;
  }
}

function keptStatuses() {
  return new Set(
    String(game.settings.get(MODULE_ID, "sceneEndKeepStatuses") ?? "")
      .split(",")
      .map((id) => normalize(id))
      .filter(Boolean)
  );
}

/** Efeito que pertence a outra coisa (efeito pai no mesmo ator ou item): não é removido sozinho. */
function hasOwnerOrigin(effect, actor) {
  if (!effect.origin) return false;
  const origin = foundry.utils.fromUuidSync(effect.origin, { strict: false });
  if (!origin) return false;
  if (origin.documentName === "Item") return true;
  return origin.documentName === "ActiveEffect" && origin.parent === actor;
}

function hasNativeDuration(effect) {
  const duration = effect.duration ?? {};
  return Boolean(duration.expiry) || Number(duration.value) > 0;
}

function sceneEndEffects(actor, keep) {
  return actor.effects.filter((effect) => {
    if (getDuration(effect)) return true; // contagem deste módulo
    if (!effect.statuses?.size) return false; // só condições
    if (effect.system?.onuse) return false;
    if (isSustainEffect(effect) || effect.duration?.expiry === "sustainEnd") return false; // sustentação
    if (hasNativeDuration(effect)) return false; // o sistema cuida das durações próprias
    if ([...effect.statuses].some((id) => keep.has(normalize(id)))) return false;
    if (hasOwnerOrigin(effect, actor)) return false; // filhos saem com o pai
    return true;
  });
}

async function cleanupSceneEnd(actors) {
  if (!game.settings.get(MODULE_ID, "sceneEndCleanup")) return;
  const keep = keptStatuses();
  const removed = [];
  for (const actor of actors) {
    if (!actor?.effects) continue;
    const effects = sceneEndEffects(actor, keep).filter((e) => actor.effects.has(e.id));
    if (!effects.length) continue;
    const ids = effects.map((e) => e.id);
    await actor.deleteEmbeddedDocuments("ActiveEffect", ids, { [MODULE_ID]: { sceneEnd: true } }).catch((err) => {
      console.warn(`${MODULE_ID} |`, err);
    });
    removed.push({ actor, effects });
  }
  if (removed.length) await sceneEndChatMessage(removed);
}

async function sceneEndChatMessage(removed) {
  const mode = game.settings.get(MODULE_ID, "notify");
  if (mode === "none") return;
  const items = removed
    .map(({ actor, effects }) => {
      const name = escapeHTML(actor.token?.name ?? actor.name);
      const list = effects.map((e) => escapeHTML(e.name)).join(", ");
      return `<li><strong>${name}:</strong> ${list}</li>`;
    })
    .join("");
  const content = `
    <div class="t20ce-chat t20ce-scene-chat">
      <h3><i class="fa-solid fa-clapperboard"></i> ${game.i18n.localize("T20CE.SceneEnd.Title")}</h3>
      <ul>${items}</ul>
    </div>`;
  const data = { content };
  if (mode === "gm") data.whisper = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
  await ChatMessage.create(data);
}

function combatActors(combat) {
  return combat ? combat.combatants.map((c) => c.actor).filter(Boolean) : [];
}

// Fim do combate.
Hooks.on("deleteCombat", (combat) => {
  if (!isResponsibleGM()) return;
  const actors = combatActors(combat);
  if (isSegmentedScene()) {
    // Com cena segmentada, o combate acaba mas a cena continua: espera o "Encerrar Cena".
    for (const actor of actors) pendingSceneActors.add(actor);
    return;
  }
  tickQueue(() => cleanupSceneEnd(new Set(actors)));
});

// Mensagem "Cena Encerrada" do sistema (botão Encerrar Cena, com ou sem combate).
Hooks.on("createChatMessage", (message) => {
  if (!isResponsibleGM()) return;
  if (!String(message.content ?? "").includes('class="scene-ended"')) return;
  // Mesmos atores que o sistema verifica: os do combate ou, sem combate, os personagens.
  const actors = new Set(pendingSceneActors);
  pendingSceneActors.clear();
  const current = combatActors(game.combat);
  if (current.length) current.forEach((a) => actors.add(a));
  else game.actors.filter((a) => a.type === "character").forEach((a) => actors.add(a));
  tickQueue(() => cleanupSceneEnd(actors));
});
