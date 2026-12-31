/**
 * Decisive Command: a leader gives an ally a command die, which the ally's next test adds and uses up.
 *
 * - `cosmere-rpg.preUseItem`: without exactly one ally targeted, the use is stopped before its focus is spent.
 * - `cosmere-rpg.useItem`: the die goes to the ally as an effect, through the GM relay when the leader's player
 *   doesn't own the ally.
 * - `cosmere-rpg.pre<Skill|Item|Attack>Roll`: the ally's dice are added to the test as terms of their own.
 *   They are used up after the roll by the roll layer's `consume` list (scripts/rolls.js).
 */
import { postLine } from './chat.js';
import { FLAGS, MODES, MODULE_ID, OPTION_KEYS, SYSTEM_ID } from './constants.js';
import { buildDuration } from './durations.js';
import { commandDie, describeDice, DICE, diceFormula, DURATION, isDecisiveCommand, RANGE } from './logic/commandDie.js';
import { nestedItems } from './logic/stances.js';
import { grantCommandDie, onGrantRequest } from './relay.js';
import { featureMode, SETTINGS } from './settings.js';
import { singleTarget } from './situational.js';
import { onTalentUsed } from './talents.js';
import { actorName, createOwnEffects, esc, safe, t } from './util.js';

export const COMMAND_DIE_STATUS = 'ep-command-die';
const IMG = 'icons/svg/d4-grey.svg';

export function registerCommandDieHooks() {
    Hooks.on(`${SYSTEM_ID}.preUseItem`, safe('preUseItem (command die)', onPreUseItem));
    Hooks.on(`${SYSTEM_ID}.useItem`, safe('useItem (command die)', onUseItem));
    for (const context of ['Skill', 'Item', 'Attack']) {
        Hooks.on(`${SYSTEM_ID}.pre${context}Roll`, safe(`pre${context}Roll (command die)`, (roll, source, config) => onPreRoll(context, roll, source, config)));
    }
    onTalentUsed('command die', onTalent);
    onGrantRequest(createDie);
}

const mode = () => featureMode(SETTINGS.COMMAND_DIE);

/* --- The leader's side --- */

const itemsOf = (actor) => [...(actor?.items?.contents ?? actor?.items ?? [])];

/** The size of an actor's command die: set by hand (`api.setCommandDie`), else d4 raised by its talents. */
export function commandDieOf(actor) {
    return commandDie(itemsOf(actor), actor?.getFlag?.(MODULE_ID, FLAGS.COMMAND_DIE_SIZE));
}

/** Set the size of an actor's command die by hand; null goes back to working it out from its talents. */
export async function setCommandDie(actor, die) {
    if (die != null && !DICE.includes(die)) throw new Error(`A command die is one of ${DICE.join(', ')}`);
    await actor.setFlag(MODULE_ID, FLAGS.COMMAND_DIE_SIZE, die ?? null);
    return commandDieOf(actor);
}

/** Distance between two actors' tokens in the scene's units, or null when it can't be measured. */
function distanceBetween(a, b) {
    const from = a?.getActiveTokens?.()?.[0];
    const to = b?.getActiveTokens?.()?.[0];
    if (!from?.center || !to?.center || !globalThis.canvas?.grid?.measurePath) return null;
    return canvas.grid.measurePath([from.center, to.center]).distance;
}

const askForTarget = (item) =>
    ui.notifications?.warn(t('notify.commandDieTarget', { action: item.name }, '{action}: target one ally first, then use it again. No focus was spent.'));

function onPreUseItem(item, options) {
    const actor = options?.actor ?? item?.actor;
    if (!isDecisiveCommand(item) || !actor?.isOwner || mode() !== MODES.FULL) return;
    const ally = singleTarget(actor);
    if (!ally) {
        askForTarget(item);
        return false;
    }
    if (!ally.isOwner && !game.users?.activeGM) {
        ui.notifications?.warn(t('notify.commandDieNoGM', { target: actorName(ally) }, 'No GM is connected to give {target} the command die. No focus was spent.'));
        return false;
    }
}

function onUseItem(item, options) {
    const actor = options?.actor ?? item?.actor;
    if (!isDecisiveCommand(item) || !actor?.isOwner) return;
    return give(actor);
}

/** The talent itself, from the sheet's talents tab: its action spends the focus, so point there when it has one. */
function onTalent(actor, talent) {
    if (!isDecisiveCommand(talent) || !actor?.isOwner || mode() === MODES.OFF) return;
    if (nestedItems(talent).some(isDecisiveCommand) || itemsOf(actor).some((i) => i.type === 'action' && isDecisiveCommand(i))) {
        ui.notifications?.info(t('notify.commandDieUseAction', { action: talent.name }, '{action}: to give the die, use it from the Actions tab (that spends the focus).'));
        return;
    }
    if (mode() === MODES.FULL && !singleTarget(actor)) return askForTarget(talent);
    return give(actor, { reminder: t('chat.commandDieFocus', null, 'Spend 1 focus by hand: this talent has no action of its own.') });
}

async function give(actor, { reminder } = {}) {
    const current = mode();
    if (current === MODES.OFF) return;
    const ally = singleTarget(actor);
    const die = commandDieOf(actor);

    if (current === MODES.REMIND) {
        await postLine(
            actor,
            t(
                'chat.commandDieRemind',
                { actor: `<b>${esc(actorName(actor))}</b>`, target: ally ? `<b>${esc(actorName(ally))}</b>` : t('chat.anAlly', null, 'an ally'), die },
                '{actor} gives {target} a command die ({die}).',
            ),
            { reminder: t('chat.commandDieRemindHint', null, 'Add it by hand to the next test, before the end of their next turn (Decisive Command is in remind-only mode).') },
        );
        return;
    }
    if (!ally) return; // the target went away between the click and the end of the use

    const distance = distanceBetween(actor, ally);
    if (distance != null && distance > RANGE) {
        ui.notifications?.warn(
            t('notify.commandDieFar', { target: actorName(ally), distance: Math.round(distance), range: RANGE }, '{target} is {distance} ft. away; Decisive Command reaches {range} ft.'),
        );
    }
    await grantCommandDie(actor, ally);
    if (reminder) {
        await postLine(actor, t('chat.commandDieUsed', { actor: `<b>${esc(actorName(actor))}</b>` }, '{actor} uses Decisive Command.'), { reminder });
    }
}

/**
 * Put a leader's command die on an ally. Runs on a client that may edit the ally (see scripts/relay.js). A die the
 * same leader gave earlier is replaced.
 * @param {Actor} giver
 * @param {Actor} ally
 */
export async function createDie(giver, ally) {
    const die = commandDieOf(giver);
    const giverName = actorName(giver);
    const old = commandDice(ally).filter((d) => d.giverUuid === giver.uuid);
    if (old.length) {
        await ally.deleteEmbeddedDocuments('ActiveEffect', old.map((d) => d.effectId), { [MODULE_ID]: { [OPTION_KEYS.ENGINE]: { reason: '' } } });
    }
    const summary = t('effect.commandDieSummary', { giver: giverName, die }, "{giver}'s command die ({die}): added to the next test before the end of the next turn.");
    const [created] = await createOwnEffects(ally, [
        {
            name: t('effect.commandDie', { giver: giverName, die }, 'Command die {die}: {giver}'),
            img: IMG,
            statuses: [COMMAND_DIE_STATUS],
            description: summary,
            flags: {
                [MODULE_ID]: {
                    [FLAGS.COMMAND_DIE]: { die, giverUuid: giver.uuid, giverName },
                    [FLAGS.DURATION]: buildDuration(ally, [...DURATION]),
                },
            },
        },
    ]);
    await postLine(
        ally,
        t(
            'chat.commandDieGiven',
            { actor: `<b>${esc(giverName)}</b>`, target: `<b>${esc(actorName(ally))}</b>`, die },
            '{actor} gives {target} a command die ({die}).',
        ),
        { detail: summary },
    );
    return created;
}

/* --- The ally's side --- */

/** The command dice an actor holds: [{effectId, die, giverUuid, giverName}]. */
export function commandDice(actor) {
    const out = [];
    for (const effect of actor?.effects ?? []) {
        const data = effect.disabled ? null : effect.getFlag(MODULE_ID, FLAGS.COMMAND_DIE);
        if (data) out.push({ effectId: effect.id, ...data });
    }
    return out;
}

function onPreRoll(context, roll, source, config) {
    if (mode() !== MODES.FULL || !Array.isArray(roll?.terms)) return;
    const actor = context === 'Skill' ? source : (config?.actor ?? source?.actor);
    const dice = commandDice(actor);
    const formula = diceFormula(dice);
    if (!formula) return;
    roll.terms = roll.terms.concat(new Roll(formula).terms.slice(1));
    roll.resetFormula?.();
    const state = roll.options[MODULE_ID] ?? {};
    let note = describeDice(dice);
    if (context === 'Attack') note += ` ${t('chat.commandDieAttack', null, 'It may go on a damage die instead: move it by hand.')}`;
    roll.options[MODULE_ID] = {
        ...state,
        note: [state.note, note].filter(Boolean).join(' '),
        consume: [...(state.consume ?? []), ...dice.map((d) => ({ actorUuid: actor.uuid, effectId: d.effectId }))],
    };
}
