import type { LanguageCode, Sentence } from '@/types';

// Two short sentences per lesson, used by the "put the words in order" exercise. Same layout as
// mocks/vocabulary.ts: index [lesson][sentence] means the same sentence in every language, so each
// one carries its meaning in every other course language. Every sentence has at least
// MIN_ORDER_TOKENS words (sentences.test checks it). Written for A1/A2 and not yet reviewed by
// native speakers (docs/KNOWN_ISSUES.md K5).

type CourseLevel = 'a1' | 'a2';

const a1: Record<LanguageCode, string[][]> = {
  ar: [
    ['مرحباً، أهلاً بك في بيتنا.', 'شكراً جزيلاً، مع السلامة.'],
    ['أنا بخير، شكراً.', 'اسمي علي، وأنت؟'],
    ['عندي خمس تفاحات.', 'اثنان زائد ثلاثة يساوي خمسة.'],
    ['لون السماء أزرق.', 'هذه التفاحة حمراء.'],
    ['أبي وأمي في البيت.', 'عندي أخ وأخت.'],
    ['آكل الخبز والبيض.', 'لا آكل اللحم.'],
    ['الحساب من فضلك.', 'أشرب الشاي بالحليب.'],
    ['أراك غداً صباحاً.', 'أين كنت أمس؟'],
    ['المدرسة قريبة من البيت.', 'أين المستشفى من فضلك؟'],
    ['امشِ مباشرة ثم يساراً.', 'تذكرة واحدة من فضلك.'],
  ],
  de: [
    ['Hallo, willkommen in unserem Haus.', 'Vielen Dank, tschüss.'],
    ['Mir geht es gut, danke.', 'Ich heiße Ali, und du?'],
    ['Ich habe fünf Äpfel.', 'Zwei plus drei ist fünf.'],
    ['Der Himmel ist blau.', 'Dieser Apfel ist rot.'],
    ['Mein Vater und meine Mutter sind zu Hause.', 'Ich habe einen Bruder und eine Schwester.'],
    ['Ich esse Brot und Eier.', 'Ich esse kein Fleisch.'],
    ['Die Rechnung, bitte.', 'Ich trinke Tee mit Milch.'],
    ['Bis morgen früh.', 'Wo warst du gestern?'],
    ['Die Schule ist in der Nähe des Hauses.', 'Wo ist das Krankenhaus, bitte?'],
    ['Geh geradeaus, dann links.', 'Eine Fahrkarte, bitte.'],
  ],
  en: [
    ['Hello, welcome to our house.', 'Thank you very much, goodbye.'],
    ['I am fine, thank you.', 'My name is Ali, and you?'],
    ['I have five apples.', 'Two plus three is five.'],
    ['The sky is blue.', 'This apple is red.'],
    ['My father and my mother are at home.', 'I have a brother and a sister.'],
    ['I eat bread and eggs.', 'I do not eat meat.'],
    ['The bill, please.', 'I drink tea with milk.'],
    ['See you tomorrow morning.', 'Where were you yesterday?'],
    ['The school is near the house.', 'Where is the hospital, please?'],
    ['Go straight ahead, then left.', 'One ticket, please.'],
  ],
  es: [
    ['Hola, bienvenido a nuestra casa.', 'Muchas gracias, adiós.'],
    ['Estoy bien, gracias.', 'Me llamo Ali, ¿y tú?'],
    ['Tengo cinco manzanas.', 'Dos más tres son cinco.'],
    ['El cielo es azul.', 'Esta manzana es roja.'],
    ['Mi padre y mi madre están en casa.', 'Tengo un hermano y una hermana.'],
    ['Como pan y huevos.', 'No como carne.'],
    ['La cuenta, por favor.', 'Bebo té con leche.'],
    ['Hasta mañana por la mañana.', '¿Dónde estabas ayer?'],
    ['La escuela está cerca de la casa.', '¿Dónde está el hospital, por favor?'],
    ['Sigue todo recto y luego a la izquierda.', 'Un billete, por favor.'],
  ],
  fr: [
    ['Bonjour, bienvenue dans notre maison.', 'Merci beaucoup, au revoir.'],
    ['Je vais bien, merci.', "Je m'appelle Ali, et toi ?"],
    ["J'ai cinq pommes.", 'Deux plus trois font cinq.'],
    ['Le ciel est bleu.', 'Cette pomme est rouge.'],
    ['Mon père et ma mère sont à la maison.', "J'ai un frère et une sœur."],
    ['Je mange du pain et des œufs.', 'Je ne mange pas de viande.'],
    ["L'addition, s'il vous plaît.", 'Je bois du thé au lait.'],
    ['À demain matin.', 'Où étais-tu hier ?'],
    ["L'école est près de la maison.", "Où est l'hôpital, s'il vous plaît ?"],
    ['Allez tout droit, puis à gauche.', "Un billet, s'il vous plaît."],
  ],
  tr: [
    ['Merhaba, evimize hoş geldiniz.', 'Çok teşekkürler, güle güle.'],
    ['İyiyim, teşekkür ederim.', 'Benim adım Ali, ya sen?'],
    ['Beş elmam var.', 'İki artı üç beş eder.'],
    ['Gökyüzünün rengi mavi.', 'Bu elma kırmızı.'],
    ['Annem ve babam evde.', 'Bir erkek kardeşim ve bir kız kardeşim var.'],
    ['Ekmek ve yumurta yiyorum.', 'Ben et yemiyorum.'],
    ['Hesabı alabilir miyim?', 'Sütlü çay içiyorum.'],
    ['Yarın sabah görüşürüz.', 'Sen dün neredeydin?'],
    ['Okul eve yakın.', 'Hastane nerede, lütfen?'],
    ['Düz gidin, sonra sola dönün.', 'Bir bilet, lütfen.'],
  ],
};

const a2: Record<LanguageCode, string[][]> = {
  ar: [
    ['أعمل من الاثنين إلى الجمعة.', 'ماذا تفعل في عطلة نهاية الأسبوع؟'],
    ['الجو حار جداً اليوم.', 'غداً سيكون الجو ممطراً.'],
    ['رأسي يؤلمني كثيراً.', 'أحتاج إلى طبيب.'],
    ['كم سعر هذا القميص؟', 'هذا الحذاء غالٍ جداً.'],
    ['أغلق النافذة من فضلك.', 'السرير في غرفة النوم.'],
    ['المعلّم يقرأ كتاباً.', 'عندي اجتماع في المكتب.'],
    ['أحب الموسيقى والقراءة.', 'نشاهد فيلماً الليلة.'],
    ['أين جواز سفري؟', 'القطار يذهب إلى المطار.'],
    ['أقرأ وأكتب كل يوم.', 'نأكل ونشرب معاً.'],
    ['أنا متعب جداً اليوم.', 'هل أنت جائع؟'],
  ],
  de: [
    ['Ich arbeite von Montag bis Freitag.', 'Was machst du am Wochenende?'],
    ['Heute ist es sehr heiß.', 'Morgen wird es regnen.'],
    ['Mein Kopf tut sehr weh.', 'Ich brauche einen Arzt.'],
    ['Wie viel kostet dieses Hemd?', 'Diese Schuhe sind sehr teuer.'],
    ['Mach bitte das Fenster zu.', 'Das Bett ist im Schlafzimmer.'],
    ['Der Lehrer liest ein Buch.', 'Ich habe eine Besprechung im Büro.'],
    ['Ich mag Musik und Lesen.', 'Wir sehen heute Abend einen Film.'],
    ['Wo ist mein Reisepass?', 'Der Zug fährt zum Flughafen.'],
    ['Ich lese und schreibe jeden Tag.', 'Wir essen und trinken zusammen.'],
    ['Ich bin heute sehr müde.', 'Hast du Hunger?'],
  ],
  en: [
    ['I work from Monday to Friday.', 'What are you doing this weekend?'],
    ['It is very hot today.', 'It will rain tomorrow.'],
    ['My head hurts a lot.', 'I need a doctor.'],
    ['How much is this shirt?', 'These shoes are very expensive.'],
    ['Close the window, please.', 'The bed is in the bedroom.'],
    ['The teacher reads a book.', 'I have a meeting at the office.'],
    ['I like music and reading.', 'We are watching a film tonight.'],
    ['Where is my passport?', 'The train goes to the airport.'],
    ['I read and write every day.', 'We eat and drink together.'],
    ['I am very tired today.', 'Are you hungry?'],
  ],
  es: [
    ['Trabajo de lunes a viernes.', '¿Qué haces el fin de semana?'],
    ['Hoy hace mucho calor.', 'Mañana va a llover.'],
    ['Me duele mucho la cabeza.', 'Necesito un médico.'],
    ['¿Cuánto cuesta esta camisa?', 'Estos zapatos son muy caros.'],
    ['Cierra la ventana, por favor.', 'La cama está en el dormitorio.'],
    ['El profesor lee un libro.', 'Tengo una reunión en la oficina.'],
    ['Me gusta la música y la lectura.', 'Vemos una película esta noche.'],
    ['¿Dónde está mi pasaporte?', 'El tren va al aeropuerto.'],
    ['Leo y escribo todos los días.', 'Comemos y bebemos juntos.'],
    ['Hoy estoy muy cansado.', '¿Tú tienes hambre?'],
  ],
  fr: [
    ['Je travaille du lundi au vendredi.', 'Que fais-tu ce week-end ?'],
    ["Il fait très chaud aujourd'hui.", 'Demain, il va pleuvoir.'],
    ["J'ai très mal à la tête.", "J'ai besoin d'un médecin."],
    ['Combien coûte cette chemise ?', 'Ces chaussures sont très chères.'],
    ["Ferme la fenêtre, s'il te plaît.", 'Le lit est dans la chambre.'],
    ['Le professeur lit un livre.', "J'ai une réunion au bureau."],
    ["J'aime la musique et la lecture.", 'Nous regardons un film ce soir.'],
    ['Où est mon passeport ?', "Le train va à l'aéroport."],
    ["Je lis et j'écris tous les jours.", 'Nous mangeons et buvons ensemble.'],
    ["Je suis très fatigué aujourd'hui.", 'Est-ce que tu as faim ?'],
  ],
  tr: [
    ['Pazartesiden cumaya çalışıyorum.', 'Hafta sonu ne yapıyorsun?'],
    ['Bugün hava çok sıcak.', 'Yarın yağmur yağacak.'],
    ['Başım çok ağrıyor.', 'Bir doktora ihtiyacım var.'],
    ['Bu gömlek ne kadar?', 'Bu ayakkabılar çok pahalı.'],
    ['Lütfen pencereyi kapat.', 'Yatak yatak odasında.'],
    ['Öğretmen kitap okuyor.', 'Ofiste bir toplantım var.'],
    ['Müziği ve okumayı severim.', 'Bu akşam film izliyoruz.'],
    ['Benim pasaportum nerede?', 'Tren havalimanına gidiyor.'],
    ['Her gün okuyorum ve yazıyorum.', 'Birlikte yiyip içiyoruz.'],
    ['Bugün çok yorgunum.', 'Sen aç mısın?'],
  ],
};

const courses: Record<CourseLevel, Record<LanguageCode, string[][]>> = { a1, a2 };
const codes = Object.keys(a1) as LanguageCode[];

const build = (code: LanguageCode, level: CourseLevel): Sentence[] => {
  const lists = courses[level];
  return lists[code].flatMap((lessonSentences, lessonIndex) =>
    lessonSentences.map((text, sentenceIndex) => ({
      id: `${code}-${level}-${lessonIndex + 1}-s${sentenceIndex + 1}`,
      lessonId: `${code}-${level}-${lessonIndex + 1}`,
      targetLanguage: code,
      text,
      translations: Object.fromEntries(
        codes.filter((other) => other !== code).map((other) => [other, lists[other][lessonIndex]![sentenceIndex]!]),
      ),
    })),
  );
};

export const sentences: Sentence[] = codes.flatMap((code) => [...build(code, 'a1'), ...build(code, 'a2')]);

/** Exposed so tests can check every language has the same shape. */
export const sentenceCourses = courses;
