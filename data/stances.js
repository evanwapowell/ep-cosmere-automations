/**
 * What stances do besides their effects and roll rules (those are in data/situational.js). Plain data, no Foundry
 * globals. Ids are compared with `normalizeId`, so `vigilant-stance` and `reactive_strike` match.
 *
 * - focusDiscount  {actions, less}: while in the stance these actions cost that much less focus
 * - freeSwitch     entering another stance from this one takes no action
 */
export const STANCES = Object.freeze({
    vigilantstance: { name: 'Vigilant Stance', focusDiscount: { actions: ['dodge', 'reactivestrike'], less: 1 }, freeSwitch: true },
});
