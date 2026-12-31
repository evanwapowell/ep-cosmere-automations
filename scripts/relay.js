/**
 * GM relay: work a player's client may not do itself, done by the active GM's client on request.
 * Today: using up an effect on an actor the player doesn't own (their attack uses up the target's Dodging), and
 * giving an ally the player's leader's command die (Decisive Command). Each request is checked on the GM's side; nothing else is accepted.
 */
import { FLAGS, MODES, MODULE_ID, OPTION_KEYS } from './constants.js';
import { isDecisiveCommand } from './logic/commandDie.js';
import { nestedItems } from './logic/stances.js';
import { rulesOf } from './rules.js';
import { featureMode, SETTINGS } from './settings.js';
import { isActiveGM, safe, t, warn } from './util.js';

const CHANNEL = `module.${MODULE_ID}`;

export function registerRelay() {
    Hooks.once('ready', () => game.socket?.on(CHANNEL, safe('relay', onMessage)));
}

/** Whether an effect is one the relay may use up: a command die, or one with a roll rule that is used up by a test. */
function isConsumable(effect) {
    return !!effect && (!!effect.getFlag(MODULE_ID, FLAGS.COMMAND_DIE) || !!rulesOf(effect).rolls?.some((rule) => rule.consume));
}

async function onMessage(message) {
    if (!isActiveGM()) return;
    if (message?.type === 'consume') await consumeLocally(message.actorUuid, message.effectId);
    else if (message?.type === 'commandDie') await grantRequested(message);
}

/* --- Command die --- */

let createDie = null;

/** Register the function that puts a command die on an ally: `(giver, ally) => Promise`. */
export function onGrantRequest(fn) {
    createDie = fn;
}

/** Whether an actor has Decisive Command (the talent, or its action). */
function canGive(actor) {
    return [...(actor?.items ?? [])].some((item) => isDecisiveCommand(item) || nestedItems(item).some(isDecisiveCommand));
}

/** The GM's side: the sender must own the leader, and the leader must have the talent. */
async function grantRequested({ giverUuid, actorUuid, userId }) {
    const giver = globalThis.fromUuidSync?.(giverUuid);
    const ally = globalThis.fromUuidSync?.(actorUuid);
    const user = game.users?.get?.(userId);
    if (!createDie || !ally || !user || !canGive(giver) || !giver.testUserPermission?.(user, 'OWNER')) return false;
    if (featureMode(SETTINGS.COMMAND_DIE) !== MODES.FULL) return false;
    await createDie(giver, ally);
    return true;
}

/**
 * Give an ally a leader's command die, through the GM when this user can't edit the ally.
 * @param {Actor} giver
 * @param {Actor} ally
 */
export async function grantCommandDie(giver, ally) {
    if (ally.isOwner || isActiveGM()) return createDie(giver, ally);
    if (!game.users?.activeGM) {
        ui.notifications?.warn(t('notify.commandDieNoGMLate', { target: ally.name }, 'No GM is connected to give {target} the command die.'));
        return null;
    }
    game.socket.emit(CHANNEL, { type: 'commandDie', giverUuid: giver.uuid, actorUuid: ally.uuid, userId: game.user.id });
    return null;
}

async function consumeLocally(actorUuid, effectId) {
    const actor = globalThis.fromUuidSync?.(actorUuid);
    const effect = actor?.effects?.get(effectId);
    if (!effect || !isConsumable(effect)) return false;
    await effect.delete({ [MODULE_ID]: { [OPTION_KEYS.ENGINE]: { reason: t('reason.used', null, 'used') } } });
    return true;
}

/**
 * Use up a situational effect, through the GM when this user can't edit its actor.
 * @param {string} actorUuid
 * @param {string} effectId
 */
export async function consumeEffect(actorUuid, effectId) {
    const actor = globalThis.fromUuidSync?.(actorUuid);
    const effect = actor?.effects?.get(effectId);
    if (!effect) return false;
    if (effect.isOwner || isActiveGM()) return consumeLocally(actorUuid, effectId);
    if (!game.users?.activeGM) {
        warn('No GM is connected to remove a used effect:', effect.name);
        ui.notifications?.warn(
            t('notify.noGM', { effect: effect.name }, 'No GM is connected to remove {effect}; remove it by hand.'),
        );
        return false;
    }
    game.socket.emit(CHANNEL, { type: 'consume', actorUuid, effectId, userId: game.user.id });
    return true;
}
