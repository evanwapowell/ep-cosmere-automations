/**
 * Talents used from the character sheet.
 *
 * The sheet calls `actor.useItem(item)` for everything (read in cosmere-rpg 3.1.2 and 3.2.2). For an action that
 * calls `item.use()`, which fires the system's hooks; for a talent it only posts the talent's card, with no hook at
 * all. So `useItem` is wrapped: after the system's card, the features that care about a talent get told.
 */
import { MODULE_ID } from './constants.js';
import { safe, warn } from './util.js';

const WRAPPED = Symbol(`${MODULE_ID}.useItem`);
const handlers = [];

/**
 * @param {string} label for the console, when it fails
 * @param {(actor: Actor, talent: Item) => unknown} fn
 */
export function onTalentUsed(label, fn) {
    handlers.push(safe(`talent used (${label})`, fn));
}

export function registerTalentHooks() {
    Hooks.once('setup', safe('setup (talents)', () => wrapUseItem()));
}

/** @param {typeof Actor} [cls] the system's actor class (default `CONFIG.Actor.documentClass`) */
export function wrapUseItem(cls = globalThis.CONFIG?.Actor?.documentClass) {
    const original = cls?.prototype?.useItem;
    if (typeof original !== 'function') {
        warn('Actor.useItem not found; using a talent from the sheet will only post its card');
        return false;
    }
    if (original[WRAPPED]) return true;
    const wrapped = async function (item, ...rest) {
        const result = await original.call(this, item, ...rest);
        if (item?.type === 'talent') for (const fn of handlers) await Promise.resolve(fn(this, item)).catch(() => {}); // `safe` has logged it
        return result;
    };
    wrapped[WRAPPED] = true;
    cls.prototype.useItem = wrapped;
    return true;
}
