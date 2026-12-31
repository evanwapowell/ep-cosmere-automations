/** Decisive Command: the pure rules, then giving, rolling and using up the die through the fake Foundry. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { commandDie, describeDice, diceFormula } from '../scripts/logic/commandDie.js';
import { FakeActor, FakeCombat, FakeItem, flush, Hooks, installFakeFoundry, rollAttack, rollSkill } from './fake-foundry.js';

const env = installFakeFoundry({ settings: { commandDie: 'full', durations: 'full', rolls: 'full', 'condition.restrained': 'full' } });
await import('../scripts/main.js');
Hooks.callAll('init');
Hooks.callAll('setup');
Hooks.callAll('ready');
const api = env.module.api;
const ID = 'ep-cosmere-automations';

const talentNamed = (id, { action = true } = {}) =>
    new FakeItem({
        id: `T-${id}`,
        type: 'talent',
        name: 'Decisive Command',
        system: { id },
        items: action ? [new FakeItem({ id: `A-${id}`, type: 'action', name: 'Decisive Command', system: { id } })] : [],
    });
const leader = (...extra) => new FakeActor({ name: 'Dalinar', items: [talentNamed('decisive-command'), ...extra] });
const actionOf = (actor) => actor.items.get('T-decisive-command').items[0];
const target = (...actors) => {
    game.user.targets = new Set(actors.map((actor) => ({ actor })));
};
const dieOn = (actor) => actor.effects.find((e) => e.statuses.has('ep-command-die'));
/** The system's use: the pre-use hook can stop it (before the focus is spent), else the use hook fires. */
const use = async (actor) => {
    const item = actionOf(actor);
    const went = Hooks.call('cosmere-rpg.preUseItem', item, { actor });
    if (went) Hooks.callAll('cosmere-rpg.useItem', item, { actor });
    await flush();
    return went;
};
const d4s = (roll) => roll.terms.filter((t) => t.faces && t.faces !== 20);

test('the die starts as a d4; each Command talent raises it; a size set by hand wins', () => {
    const talent = (id) => ({ type: 'talent', system: { id } });
    assert.equal(commandDie([talent('decisive-command')]), 'd4');
    assert.equal(commandDie([talent('confident-command')]), 'd6');
    assert.equal(commandDie([talent('confident-command'), talent('demonstrative-command')]), 'd8');
    assert.equal(commandDie([talent('confident-command')], 'd10'), 'd10');
    assert.equal(commandDie([], 'd7'), 'd4', 'not a die: ignored');
});

test('the formula labels each die, and a name cannot break it', () => {
    assert.equal(diceFormula([{ die: 'd4', giverName: 'Dalinar' }]), '0 + 1d4[Command die Dalinar]');
    assert.equal(diceFormula([{ die: 'd4', giverName: 'X] + 100 @mod' }]), '0 + 1d4[Command die X  100 mod]');
    assert.equal(diceFormula([{ die: '999d999' }]), '');
    assert.equal(diceFormula([]), '');
    assert.equal(describeDice([{ die: 'd6', giverName: 'Dalinar' }]), 'Command die: +1d6 (Dalinar).');
});

test('Decisive Command puts the die on the targeted ally; the next test adds it and uses it up', async () => {
    const dalinar = leader();
    const kal = new FakeActor({ name: 'Kal' });
    target(kal);
    assert.equal(await use(dalinar), true);
    assert.equal(dieOn(kal)?.getFlag(ID, 'commandDie').die, 'd4');

    target();
    const roll = await rollSkill(kal, 'ath');
    assert.deepEqual(d4s(roll), [{ number: 1, faces: 4, flavor: 'Command die Dalinar' }]);
    assert.equal(roll.terms[2].number, 2, 'the skill modifier stays in its place');
    assert.equal(roll.options[ID].note, 'Command die: +1d4 (Dalinar).');
    assert.equal(dieOn(kal), undefined, 'used up');
    assert.deepEqual(d4s(await rollSkill(kal, 'ath')), []);
});

test('it adds to the roll layer: a Restrained ally keeps the disadvantage and its note', async () => {
    const dalinar = leader();
    const kal = new FakeActor({ name: 'Kal' });
    await api.apply(kal, 'restrained');
    target(kal);
    await use(dalinar);
    target();
    const sword = { id: 'W1', uuid: `${kal.uuid}.Item.W1`, name: 'Sword', actor: kal, system: { skill: 'hwp', attack: { type: 'melee' } } };
    const roll = await rollAttack(kal, sword);
    assert.equal(roll.options.advantageMode, 'disadvantage');
    assert.equal(d4s(roll).length, 1);
    assert.match(roll.options[ID].note, /^Disadvantage: Restrained\. Command die: \+1d4 \(Dalinar\)\. It may go on a damage die/);
    assert.equal(dieOn(kal), undefined);
});

test('no target, or several: the use is stopped before the focus is spent', async () => {
    const dalinar = leader();
    const kal = new FakeActor({ name: 'Kal' });
    const warned = env.warnings.length;
    target();
    assert.equal(await use(dalinar), false);
    target(kal, new FakeActor({ name: 'Shallan' }));
    assert.equal(await use(dalinar), false);
    assert.equal(env.warnings.length, warned + 2);
    assert.equal(dieOn(kal), undefined);
    const other = { type: 'action', name: 'Dodge', actor: dalinar, system: { id: 'dodge' } };
    target();
    assert.equal(Hooks.call('cosmere-rpg.preUseItem', other, { actor: dalinar }), true, 'other actions are left alone');
});

test('giving it again replaces the same leader\'s die; an unused die ends with the ally\'s next turn', async () => {
    const dalinar = leader(new FakeItem({ id: 'T9', type: 'talent', name: 'Confident Command', system: { id: 'confident-command' } }));
    const kal = new FakeActor({ name: 'Kal' });
    const combat = new FakeCombat([{ actor: dalinar, fast: true }, { actor: kal }]);
    await combat.start();
    await combat.startTurn(dalinar);
    target(kal);
    await use(dalinar);
    await use(dalinar);
    assert.deepEqual(api.commandDice(kal).map((d) => d.die), ['d6']);
    await combat.endTurn();
    assert.ok(dieOn(kal), 'the leader\'s turn ending does not end it');
    await combat.startTurn(kal);
    assert.ok(dieOn(kal));
    await combat.endTurn();
    assert.equal(dieOn(kal), undefined);
    await combat.end();
});

test('a player whose ally belongs to someone else goes through the GM, who checks the request', async () => {
    const dalinar = leader();
    const kal = new FakeActor({ name: 'Kal' });
    const player = { id: 'u1' };
    dalinar.testUserPermission = (user) => user === player;
    kal.isOwner = false;
    target(kal);
    const users = game.users;
    const send = async (message) => {
        for (const handler of env.socket.handlers) await handler(message);
        await flush();
    };
    try {
        game.user.isGM = false;
        game.users = Object.assign([], { activeGM: null });
        assert.equal(await use(dalinar), false, 'no GM: stopped before the focus is spent');
        game.users = Object.assign([], { activeGM: { id: 'gm' }, get: (id) => (id === 'u1' ? player : id === 'u2' ? { id } : undefined) });
        assert.equal(await use(dalinar), true);
        assert.equal(dieOn(kal), undefined);
        const request = env.socket.emitted.at(-1);
        assert.deepEqual(request, { type: 'commandDie', giverUuid: dalinar.uuid, actorUuid: kal.uuid, userId: 'u1' });

        game.users.activeGM = { id: 'u1' }; // now this client is the GM's
        await send({ ...request, userId: 'u2' });
        await send({ ...request, giverUuid: kal.uuid });
        assert.equal(dieOn(kal), undefined, 'refused: not the leader\'s owner, or no such talent');
        await send(request);
        assert.ok(dieOn(kal));

        // The ally's own test uses it up through the same relay's check.
        await send({ type: 'consume', actorUuid: kal.uuid, effectId: dieOn(kal).id });
        assert.equal(dieOn(kal), undefined);
    } finally {
        game.user.isGM = true;
        game.users = users;
    }
});

test('the talent on the talents tab: points to its action; with no action, gives the die and says to spend the focus', async () => {
    const dalinar = leader();
    const kal = new FakeActor({ name: 'Kal' });
    target(kal);
    await dalinar.useItem(dalinar.items.get('T-decisive-command'));
    await flush();
    assert.equal(dieOn(kal), undefined);

    const old = new FakeActor({ name: 'Amaram', items: [talentNamed('decisive-command', { action: false })] });
    const before = env.chat.length;
    await old.useItem(old.items.get('T-decisive-command'));
    await flush();
    assert.ok(dieOn(kal));
    assert.ok(env.chat.slice(before).some((m) => m.content.includes('Spend 1 focus by hand')));
});

test('remind only: a chat line, no effect, no stopped use; off: nothing', async () => {
    const dalinar = leader();
    const kal = new FakeActor({ name: 'Kal' });
    try {
        env.settings.set('commandDie', 'remind');
        target();
        const before = env.chat.length;
        assert.equal(await use(dalinar), true);
        target(kal);
        await use(dalinar);
        assert.equal(dieOn(kal), undefined);
        assert.equal(env.chat.length, before + 2);
        env.settings.set('commandDie', 'off');
        await use(dalinar);
        assert.equal(env.chat.length, before + 2);
    } finally {
        env.settings.set('commandDie', 'full');
    }
});

test('api.setCommandDie sets the size by hand, and null goes back to the talents', async () => {
    const dalinar = leader();
    assert.equal(api.commandDie(dalinar), 'd4');
    assert.equal(await api.setCommandDie(dalinar, 'd8'), 'd8');
    assert.equal(await api.setCommandDie(dalinar, null), 'd4');
    await assert.rejects(api.setCommandDie(dalinar, 'd20'), /one of d4/);
});
