import { checkWrittenAnswer, normalizeAnswer } from './answerCheck';

describe('normalizeAnswer', () => {
  it('folds case, punctuation, apostrophes and spacing', () => {
    expect(normalizeAnswer('  Wie   geht’s? ', 'de')).toBe('wie geht s');
    expect(normalizeAnswer('¿Cómo estás?', 'es')).toBe('cómo estás');
    expect(normalizeAnswer('My name is…', 'en')).toBe('my name is');
  });

  it('lowercases Turkish with its own dotted/dotless i', () => {
    expect(normalizeAnswer('İYİYİM', 'tr')).toBe('iyiyim');
    expect(normalizeAnswer('KIRMIZI', 'tr')).toBe('kırmızı');
  });

  it('drops Arabic short vowels and unifies alef, yaa and taa marbuta forms', () => {
    expect(normalizeAnswer('مرحباً', 'ar')).toBe(normalizeAnswer('مرحبا', 'ar'));
    expect(normalizeAnswer('أهلاً', 'ar')).toBe('اهلا');
    expect(normalizeAnswer('مدرسة', 'ar')).toBe(normalizeAnswer('مدرسه', 'ar'));
  });
});

describe('checkWrittenAnswer', () => {
  it.each([
    ['Danke', 'Danke', 'de'],
    ['danke!', 'Danke', 'de'],
    ['what is your name', 'What is your name?', 'en'],
    ["je m'appelle", "Je m'appelle…", 'fr'],
    ['iyiyim', 'İyiyim', 'tr'],
  ] as const)('%s for %s is correct', (input, expected, language) => {
    expect(checkWrittenAnswer(input, expected, language)).toBe('correct');
  });

  it.each([
    ['tschuss', 'Tschüss', 'de'], // accent
    ['tschuess', 'Tschüss', 'de'], // one typo away once folded
    ['strasse', 'die Straße', 'de'], // ß and a missing article
    ['Apfel', 'der Apfel', 'de'], // missing article
    ['eat', 'to eat', 'en'], // missing particle
    ['oeil', "l'œil", 'fr'], // elided article and œ
    ['cafe', 'el café', 'es'],
    ['weekend', 'le week-end', 'fr'], // hyphen and spacing
    ['kirmizi', 'kırmızı', 'tr'], // dotless i
    ['Willkomen', 'Willkommen', 'de'], // one typo
    ['Entschuldgng', 'Entschuldigung', 'de'], // two typos in a long word
  ] as const)('%s for %s is almost right', (input, expected, language) => {
    expect(checkWrittenAnswer(input, expected, language)).toBe('almost');
  });

  it.each([
    ['', 'Danke', 'de'],
    ['   ', 'Danke', 'de'],
    ['Bitte', 'Danke', 'de'],
    ['tee', 'tea', 'en'], // short words get no typo allowance
    ['mardi', 'lundi', 'fr'],
    ['Entschuldi', 'Entschuldigung', 'de'],
    ['die Apfel', 'der Apfel', 'de'], // a wrong article is not a missing one
  ] as const)('%s for %s is wrong', (input, expected, language) => {
    expect(checkWrittenAnswer(input, expected, language)).toBe('wrong');
  });
});
