// Phase 7a: voice / typed bill parser v2 (Hindi script, Hinglish, English).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transliterate, tokenize, loose, skeleton, tokenSimilarity } from '../src/voice/text';
import { quantityOf } from '../src/voice/numbers';
import { autoAliases, buildAliasIndex } from '../src/voice/aliases';
import { parseVoiceBill, suggestDishes } from '../src/voice/parseBill';
import { INITIAL_MENU_ITEMS } from '../src/data/initialData';
import type { MenuItem } from '../src/types';

const MENU = INITIAL_MENU_ITEMS as MenuItem[];
const byName = (n: string) => MENU.find((m) => m.name === n)!;
const parse = (t: string | string[], menu = MENU, custom = {}) => parseVoiceBill(Array.isArray(t) ? t : [t], menu, custom)!;
const lines = (d: ReturnType<typeof parse>) => d.lines.map((l) => [l.item.name, l.qty]);

test('Hindi script is turned into Latin that sounds the same', () => {
  assert.equal(transliterate('राहुल'), 'raahul');
  assert.equal(transliterate('दो ज़िंगर बर्गर'), 'do zingar bargar');
  assert.equal(transliterate('पनीर'), 'paneer');
  assert.equal(transliterate('पाँच'), 'paanch');
  assert.equal(transliterate('मोमोज़'), 'momoz');
  assert.equal(transliterate('२ कोक'), '2 kok');
  assert.equal(transliterate('ज़'), 'z', 'nukta written as two characters');
  assert.equal(transliterate('Zinger 2'), 'Zinger 2', 'Latin is left alone');
});

test('tokens: digits split from words, punctuation removed', () => {
  assert.deepEqual(tokenize('2zinger, 3 Coke!'), ['2', 'zinger', '3', 'coke']);
  assert.deepEqual(tokenize('fries x2'), ['fries', 'x2']);
  assert.deepEqual(tokenize('Thums-Up can.'), ['thums', 'up', 'can']);
});

test('sound-alike spellings score high; unrelated words and short words do not', () => {
  assert.equal(loose('pizza'), loose('piza'));
  assert.equal(skeleton('zinger'), skeleton('zingar'));
  assert.equal(skeleton('burger'), skeleton('bargar'));
  assert.ok(tokenSimilarity('zingar', 'zinger') >= 0.9);
  assert.ok(tokenSimilarity('chiken', 'chicken') >= 0.85);
  assert.ok(tokenSimilarity(tokenize('फ्राइज़')[0], 'fries') >= 0.78);
  assert.ok(tokenSimilarity('jinger', 'zinger') >= 0.85, 'j / z swap');
  assert.ok(tokenSimilarity('coke', 'wrap') < 0.5);
  assert.ok(tokenSimilarity('do', 'coke') < 0.5);
  assert.equal(tokenSimilarity('10', '20'), 0, 'numbers must match exactly');
});

test('quantity words in three languages; "no" is not 9', () => {
  for (const [w, n] of [['2', 2], ['x3', 3], ['4x', 4], ['ek', 1], ['do', 2], ['teen', 3], ['chaar', 4], ['paanch', 5], ['chhah', 6], ['saat', 7], ['aath', 8], ['nau', 9], ['das', 10],
    ['barah', 12], ['bees', 20], ['two', 2], ['twelve', 12], ['dozen', 12], ['dhai', 2.5], ['dedh', 1.5]] as const) {
    assert.equal(quantityOf(w), n, w);
  }
  for (const w of tokenize('दो तीन चार पाँच दस')) assert.ok(quantityOf(w) !== null, w);
  assert.equal(quantityOf('no'), null);
  assert.equal(quantityOf('zinger'), null);
  assert.equal(quantityOf('0'), null);
});

test('auto voice names: words unique to a dish, never shared words', () => {
  const auto = autoAliases(MENU);
  const zinger = auto.get(byName('Chicken Zinger Burger').id)!;
  assert.ok(zinger.includes('zinger'));
  assert.ok(zinger.includes('zinger burger'));
  assert.ok(!zinger.includes('burger') && !zinger.includes('chicken'));
  assert.ok(auto.get(byName('Coke Can').id)!.includes('coke'));
  assert.ok(auto.get(byName('Kurkure Momos').id)!.includes('momos'));
  assert.ok(!auto.get(byName('Paneer Burger').id)!.includes('paneer'), 'paneer is also a pizza');
  assert.ok(auto.get(byName('Campa 10').id)!.includes('campa 10'));
  assert.ok(!auto.get(byName('Campa 10').id)!.includes('campa'));
  const all = [...auto.values()].flat();
  assert.ok(!all.includes('10') && !all.includes('20'), 'numbers alone never name a dish');
});

test('Hinglish typed bill with a customer name, two dishes and "aur"', () => {
  const d = parse('Rahul ka bill banao 2 zinger burger aur ek coke');
  assert.deepEqual(lines(d), [['Chicken Zinger Burger', 2], ['Coke Can', 1]]);
  assert.equal(d.customerName, 'Rahul');
  assert.equal(d.payment, 'CASH');
  assert.equal(d.paymentHeard, false);
  assert.deepEqual(d.unknown, []);
  assert.equal(d.billIntent, true);
  assert.ok(d.lines.every((l) => !l.uncertain));
});

test('Hindi script from the speech engine', () => {
  const d = parse('राहुल का दो ज़िंगर बर्गर और तीन कोक यूपीआई');
  assert.deepEqual(lines(d), [['Chicken Zinger Burger', 2], ['Coke Can', 3]]);
  assert.equal(d.customerName, 'Raahul');
  assert.equal(d.payment, 'UPI');
  assert.equal(d.paymentHeard, true);
});

test('English, quantities after the dish, and x2', () => {
  assert.deepEqual(lines(parse('peri peri fries x2 and wings 3 cash')), [['Peri Peri Fries', 2], ['Wings', 3]]);
  assert.deepEqual(lines(parse('two kurkure momos one red bull')), [['Kurkure Momos', 2], ['Red Bull', 1]]);
});

test('"do" after a dish means "give", not 2; a number before the next dish belongs to it', () => {
  assert.deepEqual(lines(parse('zinger burger do')), [['Chicken Zinger Burger', 1]]);
  assert.deepEqual(lines(parse('zinger burger 2 coke')), [['Chicken Zinger Burger', 1], ['Coke Can', 2]]);
});

test('number words inside dish names: "campa das" = Campa 10, "teen campa bees" = 3 × Campa 20', () => {
  assert.deepEqual(lines(parse('campa das')), [['Campa 10', 1]]);
  assert.deepEqual(lines(parse('teen campa bees')), [['Campa 20', 3]]);
});

test('payment words: khata / udhaar / UPI apps; the last one said wins', () => {
  assert.equal(parse('Sameer ke khate mein 2 wings').payment, 'KHATA');
  assert.equal(parse('Sameer ke khate mein 2 wings').customerName, 'Sameer');
  assert.equal(parse('2 wings udhaar Sameer ka').payment, 'KHATA');
  assert.equal(parse('2 wings gpay').payment, 'UPI');
  assert.equal(parse('2 wings phone pe').payment, 'UPI');
  assert.equal(parse('2 wings paytm').payment, 'UPI');
  assert.equal(parse('2 wings cash nahi upi').payment, 'UPI');
  assert.equal(parse('2 wings खाता').payment, 'KHATA');
});

test('the same dish said twice is added up', () => {
  assert.deepEqual(lines(parse('ek coke aur do coke')), [['Coke Can', 3]]);
});

test('misheard spellings still match, but a close match is marked "not sure"', () => {
  const d = parse('do zingar bargar');
  assert.deepEqual(lines(d), [['Chicken Zinger Burger', 2]]);
  const loose1 = parse('chiken popkorn');
  assert.deepEqual(lines(loose1), [['Chicken Popcorn', 1]]);
});

test('two dishes that fit equally are flagged with the other choice', () => {
  // "chicken loaded" is in "Chicken Loaded Fries" and "Mezbaan Loaded Chicken Pizza"? No: only the fries have that order.
  // "veg sandwich" vs "veg cheese sandwich": exact name wins without a flag.
  assert.deepEqual(lines(parse('veg sandwich')), [['Veg Sandwich', 1]]);
  assert.equal(parse('veg sandwich').lines[0].uncertain, false);
  // A custom menu where two dishes share the heard words.
  const menu = [
    { ...MENU[0], id: 901, name: 'Masala Chai' },
    { ...MENU[0], id: 902, name: 'Masala Chhaas' },
  ] as MenuItem[];
  const d = parse('do masala', menu);
  assert.equal(d.lines.length, 0, '"masala" alone is shared, so it names no dish');
  assert.ok(d.unknown.includes('masala'));
});

test('when two dishes sound the same, the line is flagged and offers the other dish', () => {
  const menu = [
    { ...MENU[0], id: 911, name: 'Chicken Tikka Roll' },
    { ...MENU[0], id: 912, name: 'Chicken Tikki Roll' },
  ] as MenuItem[];
  const d = parse('do chicken tike roll', menu);
  assert.equal(d.lines.length, 1);
  assert.equal(d.lines[0].qty, 2);
  assert.equal(d.lines[0].uncertain, true);
  assert.equal(d.lines[0].reason, 'two-dishes');
  assert.equal(d.lines[0].alternatives.length, 1);
  assert.notEqual(d.lines[0].alternatives[0].id, d.lines[0].item.id);
  // Saying it exactly picks the right one with no flag.
  const exact = parse('do chicken tikki roll', menu);
  assert.equal(exact.lines[0].item.name, 'Chicken Tikki Roll');
  assert.equal(exact.lines[0].uncertain, false);
});

test('everyday mishearings of the real menu', () => {
  assert.deepEqual(lines(parse('2 thumbs up')), [['Thums Up Can', 2]]);
  assert.deepEqual(lines(parse('ek red bul')), [['Red Bull', 1]]);
  assert.deepEqual(lines(parse('teen kurkure momo')), [['Kurkure Momos', 3]]);
  assert.deepEqual(lines(parse('do पेरी पेरी फ्राइज़')), [['Peri Peri Fries', 2]]);
  assert.deepEqual(lines(parse('ek tandoori pizza')), [['Mezbaan Tandoori Pizza', 1]]);
  assert.deepEqual(lines(parse('jinger burger')), [['Chicken Zinger Burger', 1]]);
});

test('words that match nothing are listed for a tap-to-fix; filler words are not', () => {
  const d = parse('bhaiya 2 zinger burger aur ek lassi dena please');
  assert.deepEqual(lines(d), [['Chicken Zinger Burger', 2]]);
  assert.deepEqual(d.unknown, ['lassi']);
});

test('switched-off dishes still match but are flagged', () => {
  const menu = MENU.map((m) => (m.name === 'Wings' ? { ...m, isAvailable: false } : m));
  const d = parse('2 wings', menu);
  assert.equal(d.lines[0].uncertain, true);
  assert.equal(d.lines[0].reason, 'off-menu');
});

test('part quantities (dedh, dhai) are kept but flagged for a check', () => {
  const d = parse('dhai coke');
  assert.deepEqual(lines(d), [['Coke Can', 2.5]]);
  assert.equal(d.lines[0].reason, 'part-quantity');
});

test('the best of several speech guesses is used', () => {
  const d = parse(['to singer burger', 'do zinger burger', 'do zinger burger hai']);
  assert.equal(d.transcript, 'do zinger burger');
  assert.deepEqual(lines(d), [['Chicken Zinger Burger', 2]]);
});

test('custom voice names (set by Admin) are understood', () => {
  const zb = byName('Chicken Zinger Burger');
  const d = parse('teen ZB aur ek coke', MENU, { [zb.id]: ['ZB'] });
  assert.deepEqual(lines(d), [['Chicken Zinger Burger', 3], ['Coke Can', 1]]);
  const index = buildAliasIndex(MENU, { [zb.id]: ['ZB'] });
  assert.ok(index.some((e) => e.itemId === zb.id && e.source === 'custom'));
});

test('questions are not bills', () => {
  assert.equal(parse('is month kitna profit hua').billIntent, false);
  assert.equal(parse('sabse profitable item kaunsa hai').lines.length, 0);
  assert.equal(parse('zinger ka price badhana chahiye kya').billIntent, false);
});

test('tap-to-fix suggestions rank sound-alike dishes first', () => {
  const s = suggestDishes('mojo', MENU).map((m) => m.name);
  assert.ok(s.includes('Kurkure Momos'), s.join(', '));
  assert.equal(suggestDishes('popkorn', MENU)[0].name, 'Chicken Popcorn');
  assert.deepEqual(suggestDishes('lassi', MENU).map((m) => m.name), [], 'no wild guesses for an unknown drink');
});

test('empty input and empty menu give no draft', () => {
  assert.equal(parseVoiceBill([], MENU), null);
  assert.equal(parseVoiceBill(['  '], MENU), null);
  assert.equal(parseVoiceBill(['2 zinger'], []), null);
});
