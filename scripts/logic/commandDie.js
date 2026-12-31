/**
 * The Leader's command die (Decisive Command). Pure functions, no Foundry globals.
 *
 * The system keeps the die's size nowhere: it starts as a d4 and some talents raise it by one size each.
 */
import { normalizeId } from './stances.js';

export const DICE = Object.freeze(['d4', 'd6', 'd8', 'd10', 'd12']);

/** The talent and action that hand the die to an ally (compared with `normalizeId`). */
export const GIVES_DIE = 'decisivecommand';

/** Talents that raise the die by one size. */
export const RAISES_DIE = Object.freeze(['confidentcommand', 'demonstrativecommand']);

export const DURATION = Object.freeze(['untilUsed', 'endOfNextTurn']);

/** How far the ally may be, in feet. */
export const RANGE = 20;

/** Whether an item (the talent, or its action) is Decisive Command. */
export const isDecisiveCommand = (item) => normalizeId(item?.system?.id) === GIVES_DIE;

/**
 * A leader's command die.
 * @param {Iterable<{type?: string, system?: {id?: string}}>} items the leader's items
 * @param {string | null | undefined} [override] a size set by hand; wins when it is a die
 * @returns {string} 'd4' … 'd12'
 */
export function commandDie(items, override) {
    if (DICE.includes(override)) return override;
    const talents = new Set([...(items ?? [])].filter((i) => i?.type === 'talent').map((i) => normalizeId(i.system?.id)));
    const steps = RAISES_DIE.filter((id) => talents.has(id)).length;
    return DICE[Math.min(steps, DICE.length - 1)];
}

/** Text that is safe inside a formula's `[…]` label. */
const label = (text) => String(text ?? '').replace(/[^\p{L}\p{N} '\-.]/gu, '').trim();

/**
 * The formula that adds command dice to a roll, starting from 0 so the first operator is part of it; '' for none.
 * @param {{die: string, giverName?: string}[]} dice
 */
export function diceFormula(dice) {
    const valid = (dice ?? []).filter((d) => DICE.includes(d?.die));
    if (!valid.length) return '';
    return ['0', ...valid.map((d) => `1${d.die}[${label(`Command die ${d.giverName ?? ''}`)}]`)].join(' + ');
}

/**
 * The line for the chat card: "Command die: +1d4 (Dalinar)."
 * @param {{die: string, giverName?: string}[]} dice
 */
export function describeDice(dice) {
    return (dice ?? []).map((d) => `Command die: +1${d.die}${d.giverName ? ` (${d.giverName})` : ''}.`).join(' ');
}
