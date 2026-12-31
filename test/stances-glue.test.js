/**
 * Stances in the shapes the system's own data has (cosmere-rpg 3.1.2 and 3.2.2, `packs/heroic-paths`): the talent
 * holds a nested action with the same id, which carries the modality; Vinestance has it on the action only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { modeItem, strayEffectUpdates, talentMode } from '../scripts/logic/stances.js';
import { FakeActor, FakeEffect, FakeItem, flush, Hooks, installFakeFoundry, rollSkill } from './fake-foundry.js';

const env = installFakeFoundry({ settings: { stances: 'full', rolls: 'full' } });
await import('../scripts/main.js');
Hooks.callAll('init');
Hooks.callAll('setup');
const api = env.module.api;

const stance = (name, { onTalent = true, effect = false } = {}) => {
    const id = name.toLowerCase();
    const action = new FakeItem({ id: `A-${id}`, type: 'action', name, system: { id, modality: 'stance' } });
    const talent = new FakeItem({ id: `T-${id}`, type: 'talent', name, img: `${id}.svg`, system: { id, modality: onTalent ? 'stance' : null }, items: [action] });
    if (effect) {
        const e = new FakeEffect({ _id: `E-${id}`, name, disabled: true, transfer: true }, talent);
        talent.effects = new Map([[e.id, e]]);
        talent.effects[Symbol.iterator] = talent.effects.values;
    }
    return { talent, action, effect: effect ? [...talent.effects][0] : null };
};
/** What the system does when such an action is used: it switches the mode itself, then fires the hook. */
const useAction = async (actor, action) => {
    await actor.setMode(action.system.modality, action.system.id);
    Hooks.callAll('cosmere-rpg.useItem', action, { actor });
    await flush();
};
const marker = (actor) => actor.effects.find((e) => e.statuses.has('ep-stance'))?.name;

test('clicking a stance talent on the sheet enters the stance, after the system posts its card', async () => {
    const { talent } = stance('Flamestance');
    const kal = new FakeActor({ name: 'Kal', items: [talent] });
    await kal.useItem(talent);
    await flush();
    assert.deepEqual(kal.cards, ['Flamestance'], 'the card is still posted');
    assert.deepEqual(kal.modeCalls, [['stance', 'flamestance']]);
    assert.equal(marker(kal), 'Stance: Flamestance');
});

test('Vinestance: only its action has the modality; the marker shows and its effect follows the stance', async () => {
    const vine = stance('Vinestance', { onTalent: false, effect: true });
    const flame = stance('Flamestance');
    const kal = new FakeActor({ name: 'Kal', items: [vine.talent, flame.talent] });

    await useAction(kal, vine.action);
    assert.equal(marker(kal), 'Stance: Vinestance');
    assert.equal(vine.effect.disabled, false, 'the defense bonus is on');

    await useAction(kal, flame.action);
    assert.equal(marker(kal), 'Stance: Flamestance');
    assert.equal(vine.effect.disabled, true, 'and off in another stance');

    await kal.useItem(vine.talent);
    await flush();
    assert.equal(vine.effect.disabled, false, 'from the talent too');
    await api.endStance(kal);
    await flush();
    assert.equal(vine.effect.disabled, true);
    assert.equal(marker(kal), undefined);
});

test('remind only: a stance action the system handles itself still gets its chat line, once', async () => {
    env.settings.set('stances', 'remind');
    try {
        const { talent, action } = stance('Ironstance');
        const kal = new FakeActor({ name: 'Kal', items: [talent] });
        const lines = () => env.chat.filter((m) => m.content?.includes('Ironstance')).length;
        await useAction(kal, action);
        assert.equal(lines(), 1);
        assert.equal(marker(kal), undefined);

        const adolin = new FakeActor({ name: 'Adolin', items: [stance('Ironstance').talent] });
        const own = [...adolin.items][0];
        await adolin.useItem(own);
        await own.use(); // another module may call this for the same click
        await flush();
        assert.equal(lines(), 2);
        assert.equal(adolin.modeCalls, undefined, 'nothing changes');
    } finally {
        env.settings.set('stances', 'full');
    }
});

test('a stance entered in remind-only mode is picked up when it is used again in full mode', async () => {
    for (const again of ['action', 'talent']) {
        const { talent, action } = stance('Flamestance');
        const kal = new FakeActor({ name: 'Kal', items: [talent] });
        env.settings.set('stances', 'remind');
        await useAction(kal, action);
        env.settings.set('stances', 'full');
        assert.equal(marker(kal), undefined);
        if (again === 'talent') await kal.useItem(talent);
        else Hooks.callAll('cosmere-rpg.useItem', action, { actor: kal }); // same mode again: Foundry sends no update
        await flush();
        assert.equal(marker(kal), 'Stance: Flamestance', again);
    }
});

test('Ironstance: Insight tests gain an advantage', async () => {
    const { talent, action } = stance('Ironstance');
    const kal = new FakeActor({ name: 'Kal', items: [talent] });
    await useAction(kal, action);
    assert.equal((await rollSkill(kal, 'ins', { fastForward: true })).options.advantageMode, 'advantage');
    assert.equal((await rollSkill(kal, 'ath', { fastForward: true })).options.advantageMode, 'none');
});

test('stance logic: which item stands for a mode, and which effects the system misses', () => {
    const vine = stance('Vinestance', { onTalent: false, effect: true });
    const flame = stance('Flamestance', { effect: true });
    const items = [vine.talent, flame.talent];
    assert.deepEqual(talentMode(vine.talent), { modality: 'stance', id: 'vinestance' });
    assert.equal(talentMode({ type: 'talent', system: { id: 'tough' } }), null);
    assert.equal(modeItem(items, 'stance', 'vinestance'), vine.talent);
    assert.equal(modeItem(items, 'stance', 'flamestance'), flame.talent);
    assert.equal(modeItem(items, 'stance', 'gone'), null);
    assert.equal(modeItem(items, 'stance', null), null);
    assert.deepEqual(strayEffectUpdates(items, 'stance', 'vinestance'), [{ effect: vine.effect, disabled: false }], 'Flamestance is the system\'s job');
    assert.deepEqual(strayEffectUpdates(items, 'stance', null), [], 'already off');
});
